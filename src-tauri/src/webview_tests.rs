use std::{sync::mpsc, thread, time::Duration};
use tauri_runtime_wry::{
    tao::{
        event_loop::EventLoopBuilder, platform::windows::EventLoopBuilderExtWindows,
        window::WindowBuilder,
    },
    wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows},
};

#[test]
fn failed_webview_creation_does_not_block_the_ui_thread() {
    let profile = tempfile::tempdir().unwrap();
    let path = profile.path().to_owned();
    let (tx, rx) = mpsc::channel();
    let ui = thread::spawn(move || {
        let event_loop = EventLoopBuilder::new().with_any_thread(true).build();
        let window = || {
            WindowBuilder::new()
                .with_visible(false)
                .build(&event_loop)
                .unwrap()
        };
        let mut context = WebContext::new(Some(path));
        let main = window();
        let _main_view = WebViewBuilder::new_with_web_context(&mut context)
            .build(&main)
            .unwrap();

        // 同一数据目录使用冲突的浏览器参数会触发 WebView2 控件创建失败。
        // Wry 0.54.2 在此路径丢失回调结果，UI 线程永久停在 wait_with_pump。
        let invalid = window();
        let result = WebViewBuilder::new_with_web_context(&mut context)
            .with_additional_browser_args("--disable-gpu")
            .build(&invalid);
        assert!(result.is_err());

        let next = window();
        let _next_view = WebViewBuilder::new_with_web_context(&mut context)
            .build(&next)
            .unwrap();
        tx.send(()).unwrap();
    });
    rx.recv_timeout(Duration::from_secs(30))
        .expect("WebView2 创建失败后 UI 线程未恢复");
    ui.join().unwrap();
}
