// https://github.com/sopaco/saga-reader/blob/main/crates/scrap/src/simulator.rs
use serde::de::DeserializeOwned;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::plugin::PluginApi;
use tauri::webview::{Cookie, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Listener, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tokio::{
    sync::{mpsc, Semaphore},
    time::{sleep, timeout, Duration, Instant},
};

use crate::models::*;

/// JS 资源稳定等待上限（毫秒），与前端 fetchWebview 默认 20s 一致
const DEFAULT_SCRAPE_TIMEOUT_MS: u64 = 20_000;
/// 在 JS 超时之外留给导航/抢救的 Rust 层宽限（与 Android SCRAPING_GRACE_MS 对齐）
const SCRAPING_GRACE_MS: u64 = 10_000;
/// 超时后抢救脚本等待回调的上限
const RESCUE_WAIT_MS: u64 = 3_000;
const PAGE_STARTED_INJECT_DELAY_MS: u64 = 1_400;
const PAGE_FINISHED_INJECT_DELAY_MS: u64 = 500;
const REDIRECT_EXTRA_DELAY_MS: u64 = 1_500;

const WINDOW_PREFIX: &str = "SCRAP_WINDOW_";
const MAX_WINDOWS: usize = 5;
type ScrapeResult = Result<String, String>;

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<Mywebview<R>> {
    Ok(Mywebview {
        app: app.clone(),
        slots: Semaphore::new(MAX_WINDOWS),
        next_id: AtomicUsize::new(1),
    })
}

pub struct Mywebview<R: Runtime> {
    app: AppHandle<R>,
    slots: Semaphore,
    next_id: AtomicUsize,
}

impl<R: Runtime> Mywebview<R> {
    pub fn ping(&self, payload: PingRequest) -> crate::Result<PingResponse> {
        Ok(PingResponse {
            value: payload.value,
        })
    }

    pub async fn fetch(&self, payload: FetchRequest) -> crate::Result<FetchResponse> {
        self.scrape(payload).await.map_err(|e| {
            if !self.slots.is_closed() {
                eprintln!("Scraping failed: {}", e);
            }
            crate::Error::Scraping(e)
        })
    }

    pub fn shutdown(&self) {
        if self.slots.is_closed() {
            return;
        }
        // destroy 只是向事件循环投递消息。直接遍历实际窗口，包含尚未返回结果或正在收尾的请求。
        self.slots.close();
        for (label, window) in self.app.webview_windows() {
            if label.starts_with(WINDOW_PREFIX) {
                destroy_window(&window);
            }
        }
    }

    async fn scrape(&self, payload: FetchRequest) -> Result<FetchResponse, String> {
        let url = Url::parse(&payload.url).map_err(|e| format!("URL parse error: {e}"))?;
        let js_timeout = payload
            .timeout
            .map(|s| s.saturating_mul(1000))
            .unwrap_or(DEFAULT_SCRAPE_TIMEOUT_MS);
        let budget = Duration::from_millis(hard_timeout_ms(js_timeout));
        let _permit = timeout(Duration::from_secs(10), self.slots.acquire())
            .await
            .map_err(|_| "Timeout waiting for available window slot")?
            .map_err(|_| "Application is shutting down")?;

        // 编号与并发槽位分离。旧窗口尚未被系统销毁时也不会复用其标签和事件名。
        let name = next_window_name(&self.next_id);
        let (tx, mut rx) = mpsc::channel(1);
        let started = Instant::now();
        let app = self.app.clone();
        let requested = url.clone();
        let use_saved_cookie = payload.use_saved_cookie;
        let target_host = url.host_str().map(str::to_owned);
        let remaining = || budget.saturating_sub(started.elapsed());
        let session = blocking_step(remaining(), "creating scrap window", move || {
            create_scraping_window(
                &app,
                &name,
                target_host,
                js_timeout,
                payload.wait_for_resources,
                tx,
            )
        })
        .await?;

        // 关闭主窗口时可能仍有建窗任务在执行。
        if self.slots.is_closed() {
            return Err("Application is shutting down".into());
        }

        let window = session.window.clone();
        // Cookie 由 WebView 的原生存储按域、路径和有效期管理。旧的扁平缓存没有作用域，不能回注。
        blocking_step(remaining(), "preparing scrap window", move || {
            if !use_saved_cookie {
                clear_cookies_for_url(&window, &url)?;
            }
            window
                .navigate(url)
                .map_err(|e| format!("Failed to navigate scrap window: {e}"))?;
            Ok(())
        })
        .await?;

        let data = wait_for_result(&mut rx, remaining(), || {
            rescue_partial_data(&session.window)
        })
        .await?;
        drop(rx);

        let window = session.window.clone();
        blocking_step(
            Duration::from_secs(3),
            "reading scrap window data",
            move || {
                let url = window
                    .url()
                    .map_err(|e| format!("Failed to read scrap URL: {e}"))?;
                let cookie = if same_cookie_origin(&requested, &url) {
                    visible_cookies(window.cookies_for_url(url.clone()).unwrap_or_default())
                } else {
                    String::new()
                };
                let (content, title, resources) =
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&data) {
                        (
                            v["content"].as_str().unwrap_or("").to_string(),
                            v["title"].as_str().unwrap_or("").to_string(),
                            parse_sniffed_resources(&v["resources"]),
                        )
                    } else {
                        (data, window.title().unwrap_or_default(), vec![])
                    };
                Ok(FetchResponse {
                    content,
                    url: url.to_string(),
                    cookie,
                    title,
                    resources,
                })
            },
        )
        .await
    }
}

// WebView2 同步调用可能等待 UI 线程。限制异步请求等待时间，超时后仍由 ScrapSession 负责销毁窗口。
async fn blocking_step<T: Send + 'static>(
    budget: Duration,
    stage: &'static str,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if budget.is_zero() {
        return Err(format!("Timeout {stage}"));
    }
    timeout(budget, tokio::task::spawn_blocking(work))
        .await
        .map_err(|_| format!("Timeout {stage}"))?
        .map_err(|e| format!("Failed {stage}: {e}"))?
}

fn next_window_name(counter: &AtomicUsize) -> String {
    format!("{WINDOW_PREFIX}{}", counter.fetch_add(1, Ordering::Relaxed))
}

struct ScrapSession<R: Runtime> {
    window: WebviewWindow<R>,
    listener: tauri::EventId,
    destroyed: Arc<AtomicBool>,
}

impl<R: Runtime> Drop for ScrapSession<R> {
    fn drop(&mut self) {
        self.window.unlisten(self.listener);
        if !self.destroyed.load(Ordering::Acquire) {
            destroy_window(&self.window);
        }
    }
}

fn destroy_window<R: Runtime>(window: &WebviewWindow<R>) {
    if let Err(e) = window.destroy() {
        eprintln!("[mywebview] Failed to destroy {}: {e}", window.label());
    }
}

fn hard_timeout_ms(js_timeout_ms: u64) -> u64 {
    js_timeout_ms.saturating_add(SCRAPING_GRACE_MS)
}

fn build_scraping_script(window_name: &str, timeout_ms: u64, target_type: Option<&str>) -> String {
    SCRAPING_SCRIPT
        .replace("{{window_id}}", window_name)
        .replace("{{timeout}}", &timeout_ms.to_string())
        .replace("{{target_type}}", target_type.unwrap_or(""))
}

fn scrape_event_name(window_name: &str) -> String {
    format!("wuji_event_scrap_{}", window_name)
}

async fn wait_for_result(
    rx: &mut mpsc::Receiver<ScrapeResult>,
    remaining: Duration,
    rescue: impl FnOnce() -> Result<(), String>,
) -> ScrapeResult {
    // 抢救与正常回调共用同一通道，超时边界上迟到的结果仍可使用。
    let result = match timeout(remaining, rx.recv()).await {
        Ok(result) => result,
        Err(_) => {
            rescue()?;
            timeout(Duration::from_millis(RESCUE_WAIT_MS), rx.recv())
                .await
                .map_err(|_| "Operation timed out at Rust level")?
        }
    };
    result.ok_or("Scrap window channel closed")?
}

fn rescue_partial_data<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    let rescue_event = scrape_event_name(window.label());
    // 注入抢救脚本：立即收集现有数据并 emit
    let rescue_script = format!(
        r#"(function(){{
            try{{
                var r=(window.__wuji_sniffed__||[]).map(function(x){{
                    return{{url:x.url,type:x.type||'other',resourceType:x.type||'other',method:x.method||'GET',contentType:x.contentType||null,size:x.size||null}};
                }});
                var d=JSON.stringify({{
                    content:document.documentElement?document.documentElement.innerHTML:'',
                    title:document.title||'',
                    resources:r
                }});
                window.__TAURI__.event.emit('{}',d);
            }}catch(e){{
                window.__TAURI__.event.emit('{}',JSON.stringify({{content:'',title:'',resources:[]}}));
            }}
        }})()"#,
        rescue_event, rescue_event
    );

    window
        .eval(&rescue_script)
        .map_err(|e| format!("Failed to rescue scrap data: {e}"))
}

/// 从 JSON 中解析嗅探到的资源列表
fn parse_sniffed_resources(v: &serde_json::Value) -> Vec<SniffedResource> {
    let mut resources = Vec::new();
    if let Some(arr) = v.as_array() {
        for item in arr {
            let url = item["url"].as_str().unwrap_or("").to_string();
            if url.is_empty() {
                continue;
            }
            // 优先从 resourceType 获取，兼容 type
            let r_type = item["resourceType"]
                .as_str()
                .or_else(|| item["type"].as_str())
                .unwrap_or("other")
                .to_string();

            resources.push(SniffedResource {
                url,
                r#type: r_type.clone(),
                resource_type: r_type,
                method: item["method"].as_str().map(|s| s.to_string()),
                content_type: item["contentType"].as_str().map(|s| s.to_string()),
                size: item["size"].as_u64(),
                request_data: item["requestData"].as_str().map(|s| s.to_string()),
                response_body: item["responseBody"].as_str().map(|s| s.to_string()),
            });
        }
    }
    resources
}

fn clear_cookies_for_url<R: Runtime>(window: &WebviewWindow<R>, url: &Url) -> Result<(), String> {
    let cookies = window
        .cookies_for_url(url.clone())
        .map_err(|e| format!("Failed to read cookies: {}", e))?;
    for cookie in cookies {
        let _ = window.delete_cookie(cookie);
    }
    Ok(())
}

fn same_cookie_origin(requested: &Url, final_url: &Url) -> bool {
    matches!(requested.scheme(), "http" | "https") && requested.origin() == final_url.origin()
}

fn visible_cookies(cookies: Vec<Cookie<'static>>) -> String {
    cookies
        .into_iter()
        .filter(|cookie| !cookie.http_only().unwrap_or(false))
        .map(|cookie| format!("{}={}", cookie.name(), cookie.value()))
        .collect::<Vec<_>>()
        .join("; ")
}

fn create_scraping_window<R: Runtime>(
    app_handle: &AppHandle<R>,
    window_name: &str,
    target_host: Option<String>,
    timeout: u64,
    wait_for_resources: Option<String>,
    tx: mpsc::Sender<ScrapeResult>,
) -> Result<ScrapSession<R>, String> {
    let redirect_times = Arc::new(AtomicUsize::new(0));
    // 采集脚本是否已成功注入（注入后忽略 iframe/广告触发的后续加载事件）
    let scraping_script_injected = Arc::new(AtomicBool::new(false));
    let blank_url = Url::parse("about:blank").map_err(|e| format!("URL parse error: {}", e))?;

    let builder =
        WebviewWindowBuilder::new(app_handle, window_name, WebviewUrl::External(blank_url))
            // 注入嗅探初始化脚本（拦截 XHR/Fetch、扫描媒体标签）
            .initialization_script(SNIFF_INIT_SCRIPT)
            // 阻止 window.open 弹出的广告页，避免抢走 WebView 焦点或干扰采集
            .on_new_window(|_url, _features| NewWindowResponse::Deny)
            .on_navigation({
                let counter = redirect_times.clone();
                move |nav_url| {
                    // WebView2 会对 iframe 导航也回调；仅统计目标站内的主文档跳转，避免广告 iframe 拉长等待
                    let is_same_site = target_host
                        .as_deref()
                        .zip(nav_url.host_str())
                        .map(|(a, b)| a == b)
                        .unwrap_or(false);
                    if is_same_site {
                        counter.fetch_add(1, Ordering::Relaxed);
                    }
                    true
                }
            })
            .on_page_load({
                let tx = tx.clone();
                move |window, payload| {
                    if payload.url().as_str() == "about:blank" || tx.is_closed() {
                        return;
                    }
                    let delay = match payload.event() {
                        PageLoadEvent::Started => PAGE_STARTED_INJECT_DELAY_MS,
                        PageLoadEvent::Finished => PAGE_FINISHED_INJECT_DELAY_MS,
                    };
                    let redirect_delay = if redirect_times.load(Ordering::Relaxed) > 0 {
                        REDIRECT_EXTRA_DELAY_MS
                    } else {
                        0
                    };
                    let injected = scraping_script_injected.clone();
                    let target_type = wait_for_resources.clone();
                    let tx = tx.clone();
                    tauri::async_runtime::spawn(async move {
                        sleep(Duration::from_millis(delay + redirect_delay)).await;
                        if tx.is_closed() || injected.swap(true, Ordering::Relaxed) {
                            return;
                        }
                        let script =
                            build_scraping_script(window.label(), timeout, target_type.as_deref());
                        if let Err(e) = window.eval(&script) {
                            let _ =
                                tx.try_send(Err(format!("Failed to inject scraping script: {e}")));
                        }
                    });
                }
            })
            .disable_drag_drop_handler()
            .title(window_name)
            .inner_size(1920.0, 1080.0)
            .visible(false);

    // 同一数据目录的 WebView2 必须使用一致的浏览器参数，否则可能只注册了标签却无法导航。
    #[cfg(windows)]
    let builder = match app_handle
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        Some(args) => builder.additional_browser_args(args),
        None => builder,
    };

    let window = builder
        .build()
        .map_err(|e| format!("Failed to create window: {}", e))?;

    // 导航前安装监听器。销毁只通知本次请求，不再读取已失效窗口的 Cookie 或 URL。
    let result_tx = tx.clone();
    // 正常脚本与超时抢救可能同时回传。由通道接收首个结果，统一在 Drop 中注销。
    let listener = window.listen(scrape_event_name(window_name), move |event| {
        let _ = result_tx.try_send(Ok(process_payload(event.payload())));
    });
    let destroyed = Arc::new(AtomicBool::new(false));
    let session = ScrapSession {
        window,
        listener,
        destroyed: destroyed.clone(),
    };
    session.window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            destroyed.store(true, Ordering::Release);
            let _ = tx.try_send(Err("Scrap window was destroyed".into()));
        }
    });
    Ok(session)
}

// 处理payload
fn process_payload(payload: &str) -> String {
    serde_json::from_str(payload).unwrap_or_else(|_| payload.to_string())
}

// ============================================================
// 嗅探初始化脚本（页面加载前注入）：
//   - 静音所有媒体元素
//   - 拦截 XHR（XMLHttpRequest.open/send）
//   - 拦截 Fetch API
//   - 用 MutationObserver 扫描动态插入的 video/audio/img/source 元素
//   所有捕获的 URL 存入 window.__wuji_sniffed__
// ============================================================
const SNIFF_INIT_SCRIPT: &str = include_str!("../scripts/sniff_init.js");

// ============================================================
// 桌面端爬取脚本（Tauri 事件回传，与 Android assets/scraping.js 轮询版分离）
// ============================================================
const SCRAPING_SCRIPT: &str = concat!(
    include_str!("../scripts/play_trigger.js"),
    "\n",
    include_str!("../scripts/scraping.js"),
);

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn extension_cookies_exclude_http_only_and_cross_origin_redirects() {
        let requested = Url::parse("https://a.example/one").unwrap();
        assert!(same_cookie_origin(
            &requested,
            &requested.join("/two").unwrap()
        ));
        for url in [
            "https://b.example/",
            "https://a.example:8443/",
            "http://a.example/",
        ] {
            assert!(!same_cookie_origin(&requested, &Url::parse(url).unwrap()));
        }
        assert_eq!(
            visible_cookies(vec![
                Cookie::parse("theme=dark").unwrap(),
                Cookie::parse("session=private; HttpOnly").unwrap(),
            ]),
            "theme=dark"
        );
    }

    #[test]
    fn concurrent_requests_never_reuse_window_or_event_names() {
        let counter = AtomicUsize::new(1);
        let events = std::thread::scope(|scope| {
            let workers: Vec<_> = (0..MAX_WINDOWS)
                .map(|_| {
                    scope.spawn(|| {
                        (0..20)
                            .map(|_| scrape_event_name(&next_window_name(&counter)))
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            workers
                .into_iter()
                .flat_map(|worker| worker.join().unwrap())
                .collect::<HashSet<_>>()
        });
        assert_eq!(events.len(), MAX_WINDOWS * 20);
    }

    #[tokio::test]
    async fn destruction_is_an_error_and_skips_rescue() {
        let (tx, mut rx) = mpsc::channel(1);
        tx.try_send(Err("destroyed".into())).unwrap();
        let result = wait_for_result(&mut rx, Duration::ZERO, || panic!("unexpected rescue")).await;
        assert_eq!(result.unwrap_err(), "destroyed");
    }

    #[tokio::test]
    async fn timeout_still_accepts_a_late_result_and_ignores_duplicate_notifications() {
        let (tx, mut rx) = mpsc::channel(1);
        let result = wait_for_result(&mut rx, Duration::ZERO, || {
            tx.try_send(Ok("page".into())).unwrap();
            assert!(tx.try_send(Err("destroyed".into())).is_err());
            Ok(())
        })
        .await;
        assert_eq!(result.unwrap(), "page");
    }
}
