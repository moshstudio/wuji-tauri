use m3u8_rs::{AlternativeMediaType, Playlist};
use reqwest;
use std::collections::HashMap;
use std::convert::Infallible;
use std::net::TcpListener;
use std::sync::atomic::{AtomicU16, Ordering};
use std::time::{Duration, Instant};
use unicase::Ascii;
use url::Url;
use urlencoding::{decode, encode};
use warp::http::header::HeaderName as WarpHeaderName;
use warp::reply::Reply;
use warp::{self, Filter};

// Constants
const HOST: &str = "http://127.0.0.1";
const LAN_HOST_PLACEHOLDER: &str = "__LAN_HOST__";
const DEFAULT_START_PORT: u16 = 1430;
const CAST_DEFAULT_START_PORT: u16 = 2430;
const PORT_SCAN_RANGE: u16 = 100;
const REQUEST_TIMEOUT_SECS: u64 = 60;
const IMAGE_TIMEOUT: Duration = Duration::from_secs(15);
const CONNECT_TIMEOUT_SECS: u64 = 15;
const MAX_REDIRECT_COUNT: u8 = 10;

// Store actual port
static ACTUAL_PORT: AtomicU16 = AtomicU16::new(0);
static CAST_ACTUAL_PORT: AtomicU16 = AtomicU16::new(0);

fn insert_header_pair(header_map: &mut reqwest::header::HeaderMap, name: &str, value: &str) {
    if let Ok(header_name) = name.parse::<http::header::HeaderName>() {
        if let Ok(header_value) = http::HeaderValue::from_str(value) {
            header_map.insert(header_name, header_value);
        }
    }
}

/// Parse headers embedded in proxy URL path.
///
/// New format: urlencoded JSON object `{"User-Agent":"...","Referer":"..."}`.
/// Legacy format: urlencoded `Name:value,Name2:value2` (breaks when values contain `,`).
fn parse_encoded_headers(headers_part: &str) -> reqwest::header::HeaderMap {
    let mut header_map = reqwest::header::HeaderMap::new();

    let decoded_headers = urlencoding::decode(headers_part).unwrap_or_default();
    if decoded_headers.is_empty() || decoded_headers == "_" {
        return header_map;
    }

    // Preferred: JSON map (safe for commas / colons inside header values)
    if decoded_headers.starts_with('{') {
        if let Ok(map) = serde_json::from_str::<HashMap<String, String>>(&decoded_headers) {
            for (name, value) in map {
                insert_header_pair(&mut header_map, &name, &value);
            }
            return header_map;
        }
    }

    // Legacy comma-separated `Name:value` pairs
    for header_pair in decoded_headers.split(',') {
        if let Some((name_part, value_part)) = header_pair.split_once(':') {
            insert_header_pair(&mut header_map, name_part, value_part);
        }
    }
    header_map
}

// Helper function to merge headers, excluding specific ones
fn merge_headers(
    target: &mut reqwest::header::HeaderMap,
    source: reqwest::header::HeaderMap,
    excluded: &[reqwest::header::HeaderName],
) {
    for (name, value) in source.iter() {
        if !excluded.contains(name) && !target.contains_key(name) {
            target.insert(name.clone(), value.clone());
        }
    }
}

async fn get_m3u8_content_async(
    headers_part: String,
    url: String,
    headers: warp::http::HeaderMap,
) -> Result<impl warp::Reply, Infallible> {
    get_m3u8_content_with_redirect(headers_part, url, headers, 0).await
}

fn get_m3u8_content_with_redirect(
    headers_part: String,
    url: String,
    headers: warp::http::HeaderMap,
    redirect_count: u8,
) -> std::pin::Pin<
    Box<dyn std::future::Future<Output = Result<warp::http::Response<String>, Infallible>> + Send>,
> {
    Box::pin(async move {
        // Prevent infinite redirects
        if redirect_count >= MAX_REDIRECT_COUNT {
            return Ok(warp::http::Response::builder()
                .status(508) // Loop Detected
                .body("Too many redirects".to_string())
                .unwrap());
        }

        // Parse headers from encoded part
        let mut header_map = parse_encoded_headers(&headers_part);

        // Merge request headers (excluding host, referer, origin)
        let excluded_headers = [
            reqwest::header::HOST,
            reqwest::header::REFERER,
            reqwest::header::ORIGIN,
        ];
        let reqwest_headers = convert_to_reqwest_headers(headers);
        merge_headers(&mut header_map, reqwest_headers, &excluded_headers[..]);

        // Create HTTP client
        let client = get_m3u8_http_client();

        #[cfg(debug_assertions)]
        println!("[M3U8] Request: url={}, headers={:?}", &url, &header_map);

        // Send request
        let response = match client.get(&url).headers(header_map).send().await {
            Ok(resp) => resp,
            Err(e) => {
                eprintln!("[M3U8] Request failed: {}", e);
                return Ok(warp::http::Response::builder()
                    .status(500)
                    .body("".to_string())
                    .unwrap());
            }
        };

        let response_status = response.status();
        let response_headers = response.headers().clone();

        // Handle redirects
        if response_status.is_redirection() {
            if let Some(location) = response_headers.get("Location") {
                if let Ok(redirect_url) = location.to_str() {
                    return get_m3u8_content_with_redirect(
                        headers_part,
                        redirect_url.to_string(),
                        warp::http::HeaderMap::new(),
                        redirect_count + 1,
                    )
                    .await;
                }
            }
        }

        // Process normal response
        if !response_status.is_success() {
            let error_content = response.text().await.unwrap_or_default();
            return Ok(warp::http::Response::builder()
                .status(response_status.as_u16())
                .body(error_content)
                .unwrap());
        }

        let m3u8_content = match response.text().await {
            Ok(content) => process_m3u8(&url, &content, &headers_part),
            Err(e) => {
                eprintln!("[M3U8] Failed to read response body: {}", e);
                "".to_string()
            }
        };

        #[cfg(debug_assertions)]
        println!(
            "[M3U8] Response: status={}, content_length={}",
            response_status.as_u16(),
            m3u8_content.len()
        );

        let content_type = response_headers
            .get("Content-Type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/vnd.apple.mpegurl");

        Ok(warp::http::Response::builder()
            .status(200)
            .header("Content-Type", content_type)
            .body(m3u8_content)
            .unwrap())
    })
}
fn smart_parse_m3u8(content: &str) -> Result<Playlist, Box<dyn std::error::Error>> {
    let cleaned_content = content.trim_start_matches('+').trim();
    let content_bytes = cleaned_content.as_bytes();

    // Try general parsing first
    if let Ok(playlist) = m3u8_rs::parse_playlist_res(content_bytes) {
        return Ok(playlist);
    }

    // Try as Master Playlist
    if let Ok(master_pl) = m3u8_rs::parse_master_playlist_res(content_bytes) {
        return Ok(Playlist::MasterPlaylist(master_pl));
    }

    // Try as Media Playlist
    if let Ok(media_pl) = m3u8_rs::parse_media_playlist_res(content_bytes) {
        return Ok(Playlist::MediaPlaylist(media_pl));
    }

    // All parsing attempts failed
    Err(if content.len() > 500 {
        format!(
            "Failed to parse M3U8: Invalid format. Content length: {} chars",
            content.len()
        )
    } else {
        format!(
            "Failed to parse M3U8: Invalid format. Content: '{}'",
            content
        )
    }
    .into())
}
/// Helper function to check if a URL is valid
fn is_valid_url(url: &str) -> bool {
    if url.is_empty() {
        return false;
    }
    // Check if it's an HTTP/HTTPS URL
    if url.starts_with("http://") || url.starts_with("https://") {
        return true;
    }
    // Check if it's a relative path (considered valid)
    if !url.contains("://") {
        return true;
    }
    false
}

/// Process m3u8 content and rewrite URLs to use proxy
fn process_m3u8(m3u8_path: &str, content: &str, headers_part: &str) -> String {
    if content.is_empty() {
        return String::new();
    }

    // discontinuity-group 贴片广告过滤；失败或空结果回退原文
    let clean_content = crate::proxy_plugin::ad_remove::remove_ads(content).unwrap_or_else(|err| {
        #[cfg(debug_assertions)]
        println!("[M3U8] AdRemove rollback: {}", err);
        content.to_string()
    });

    let mut modified_content = clean_content.clone();
    let base_url = Url::parse(m3u8_path).ok();

    match smart_parse_m3u8(&clean_content) {
        Ok(Playlist::MediaPlaylist(mut pl)) => {
            #[cfg(debug_assertions)]
            println!("[M3U8] Processing MediaPlaylist {:?}", pl);

            // Remove invalid encryption keys from segments
            pl.segments.iter_mut().for_each(|segment| {
                // 检查并移除 segment.key 中的无效密钥
                if let Some(ref key) = segment.key {
                    if let Some(ref uri) = key.uri {
                        if !is_valid_url(uri) {
                            #[cfg(debug_assertions)]
                            println!("[M3U8] Removing invalid key URI from segment.key: {}", uri);
                            segment.key = None;
                        }
                    }
                }

                // 检查并移除 unknown_tags 中的 X-KEY 标签
                segment.unknown_tags.retain(|tag| {
                    if tag.tag == "X-KEY" {
                        #[cfg(debug_assertions)]
                        println!("[M3U8] Removing X-KEY from unknown_tags: {:?}", tag);
                        false // 移除这个标签
                    } else {
                        true // 保留其他标签
                    }
                });
            });

            // Rewrite segment URIs to use proxy
            pl.segments.iter_mut().for_each(|segment| {
                let port = ACTUAL_PORT.load(Ordering::SeqCst);
                let path_prefix = format!("{}:{}/ts/{}/", HOST, port, headers_part);

                if let Some(ref mut key) = segment.key {
                    if let Some(ref uri) = key.uri {
                        let replaced_uri = if uri.starts_with("http") {
                            Some(format!("{}{}", path_prefix, encode(uri)))
                        } else if let Some(ref base) = base_url {
                            if let Ok(joined) = base.join(uri) {
                                Some(format!("{}{}", path_prefix, encode(joined.as_str())))
                            } else {
                                None
                            }
                        } else {
                            None
                        };

                        if let Some(new_uri) = replaced_uri {
                            key.uri = Some(new_uri);
                        }
                    }
                }

                if segment.uri.starts_with("http") {
                    segment.uri = format!("{}{}", path_prefix, encode(&segment.uri));
                } else if let Some(ref base) = base_url {
                    if let Ok(real_url) = base.join(&segment.uri) {
                        segment.uri = format!("{}{}", path_prefix, encode(real_url.as_str()));
                    }
                }
            });
            let mut v: Vec<u8> = Vec::new();
            if pl.write_to(&mut v).is_ok() {
                if let Ok(s) = String::from_utf8(v) {
                    modified_content = s;
                }
            }
        }
        Ok(Playlist::MasterPlaylist(mut pl)) => {
            #[cfg(debug_assertions)]
            println!("[M3U8] Processing MasterPlaylist");
            // println!("{:?}", pl.alternatives);
            let port = ACTUAL_PORT.load(Ordering::SeqCst);

            let path_prefix = format!("{}:{}/m3u8/{}/", HOST, port, headers_part);

            // Process audio
            pl.alternatives.iter_mut().for_each(|media| {
                if media.media_type == AlternativeMediaType::Audio && media.uri.is_some() {
                    let uri = media.uri.as_ref().unwrap();
                    if uri.starts_with("http") {
                        media.uri = Some(format!("{}{}", path_prefix, encode(uri)));
                    } else if let Some(ref base) = base_url {
                        if let Ok(real_url) = base.join(uri) {
                            media.uri =
                                Some(format!("{}{}", &path_prefix, encode(real_url.as_str())));
                        }
                    }
                }
            });

            // Process m3u8 variant list
            pl.variants.iter_mut().for_each(|variant| {
                if variant.uri.starts_with("http") {
                    variant.uri = format!("{}{}", path_prefix, encode(&variant.uri));
                } else if let Some(ref base) = base_url {
                    if let Ok(real_url) = base.join(&variant.uri) {
                        variant.uri = format!("{}{}", &path_prefix, encode(real_url.as_str()));
                    }
                }
            });
            let mut v: Vec<u8> = Vec::new();
            if pl.write_to(&mut v).is_ok() {
                if let Ok(s) = String::from_utf8(v) {
                    modified_content = s;
                }
            }
        }
        Err(e) => {
            eprintln!("[M3U8] Failed to parse playlist: {}", e);
        }
    }

    modified_content
}

/// Proxy TS segments
async fn get_ts_content_async(
    headers_part: String,
    url: String,
    headers: warp::http::HeaderMap,
) -> Result<impl warp::Reply, Infallible> {
    #[cfg(debug_assertions)]
    println!("[TS] Proxying: {} {}", headers_part, url);
    let mut header_map = parse_encoded_headers(&headers_part);

    // Merge request headers (excluding host, referer, origin)
    let excluded_headers = [
        reqwest::header::HOST,
        reqwest::header::REFERER,
        reqwest::header::ORIGIN,
    ];
    let reqwest_headers = convert_to_reqwest_headers(headers);
    merge_headers(&mut header_map, reqwest_headers, &excluded_headers[..]);
    let client = get_m3u8_http_client();

    let response = match client.get(&url).headers(header_map).send().await {
        Ok(res) => res,
        Err(e) => {
            eprintln!("[TS] Request failed: {}", e);
            return Ok(warp::http::Response::builder()
                .status(500)
                .header("Content-Type", "video/mp2t")
                .body(warp::hyper::Body::empty())
                .unwrap());
        }
    };

    let response_status = warp::http::StatusCode::from_u16(response.status().as_u16())
        .unwrap_or(warp::http::StatusCode::INTERNAL_SERVER_ERROR);
    let response_headers = response.headers().clone();

    let response_body = response.bytes_stream();
    let body = warp::hyper::Body::wrap_stream(response_body);
    let mut reply = warp::http::Response::new(body);

    *reply.status_mut() = response_status;
    *reply.headers_mut() = remove_hop_headers(&convert_to_wrap_headers(response_headers));

    Ok(reply)
}

/// Hop-by-hop headers (RFC 7230), matched case-insensitively via unicase::Ascii.
fn is_hop_header(header_name: &str) -> bool {
    const HOP_HEADERS: &[Ascii<&str>] = &[
        Ascii::new("Connection"),
        Ascii::new("Keep-Alive"),
        Ascii::new("Proxy-Authenticate"),
        Ascii::new("Proxy-Authorization"),
        Ascii::new("Te"),
        Ascii::new("Trailers"),
        Ascii::new("Transfer-Encoding"),
        Ascii::new("Upgrade"),
    ];
    HOP_HEADERS.iter().any(|h| h == &header_name)
}

fn remove_hop_headers(
    headers: &warp::http::HeaderMap<warp::http::HeaderValue>,
) -> warp::http::HeaderMap<warp::http::HeaderValue> {
    headers
        .iter()
        .filter_map(|(k, v)| {
            if !is_hop_header(k.as_str()) {
                Some((k.clone(), v.clone()))
            } else {
                None
            }
        })
        .collect()
}

fn is_image_request(headers: &warp::http::HeaderMap) -> bool {
    if let Some(dest) = headers.get("sec-fetch-dest") {
        return dest == "image";
    }
    // 旧版 WebView 可能不发送 Fetch Metadata。
    headers
        .get(warp::http::header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|accept| accept.starts_with("image/"))
}

async fn handle_proxy_request(
    headers_part: &str,
    encoded_url: &str,
    params: Option<String>,
    method: warp::http::Method,
    headers: warp::http::HeaderMap,
    body: warp::hyper::body::Bytes,
) -> Result<impl warp::Reply, warp::Rejection> {
    let image_deadline = is_image_request(&headers).then(|| Instant::now() + IMAGE_TIMEOUT);
    handle_proxy_request_with_redirect(
        headers_part.to_string(),
        encoded_url.to_string(),
        params,
        method,
        headers,
        body,
        0,
        image_deadline,
    )
    .await
}

fn handle_proxy_request_with_redirect(
    headers_part: String,
    encoded_url: String,
    params: Option<String>,
    method: warp::http::Method,
    headers: warp::http::HeaderMap,
    body: warp::hyper::body::Bytes,
    redirect_count: u8,
    image_deadline: Option<Instant>,
) -> std::pin::Pin<
    Box<
        dyn std::future::Future<
                Output = Result<warp::http::Response<warp::hyper::Body>, warp::Rejection>,
            > + Send,
    >,
> {
    Box::pin(async move {
        // Prevent infinite redirects
        if redirect_count >= MAX_REDIRECT_COUNT {
            let reply = warp::reply::with_status(
                "Too many redirects".to_string(),
                warp::http::StatusCode::LOOP_DETECTED,
            );
            return Ok(reply.into_response());
        }

        // Decode URL
        let url_cow = match urlencoding::decode(&encoded_url) {
            Ok(decoded) => decoded,
            Err(e) => {
                let reply = warp::reply::with_status(
                    format!("Invalid URL encoding: {}", e),
                    warp::http::StatusCode::BAD_REQUEST,
                );
                return Ok(reply.into_response());
            }
        };

        let uri: warp::http::Uri = match url_cow.parse() {
            Ok(u) => u,
            Err(e) => {
                let reply = warp::reply::with_status(
                    format!("Invalid target URL: {}", e),
                    warp::http::StatusCode::BAD_REQUEST,
                );
                return Ok(reply.into_response());
            }
        };

        let mut url = match params.as_ref() {
            Some(p) => format!("{}?{}", uri, p),
            None => uri.to_string(),
        };

        if url.starts_with("//") {
            url = format!("http:{}", url);
        }

        // Parse headers from encoded part
        let mut header_map = parse_encoded_headers(&headers_part);

        // Merge request headers
        let excluded_headers = [
            reqwest::header::HOST,
            reqwest::header::REFERER,
            reqwest::header::ORIGIN,
        ];
        let reqwest_headers = convert_to_reqwest_headers(headers);
        merge_headers(&mut header_map, reqwest_headers, &excluded_headers[..]);

        #[cfg(debug_assertions)]
        println!(
            "[Proxy] Request: method={}, url={}, headers={:?}, body_len={}",
            method,
            &url,
            &header_map,
            body.len()
        );

        // Create HTTP client (with certificate verification disabled)
        let client = get_proxy_http_client();

        // Build request
        let mut reqwest_request = match client
            .request(convert_to_reqwest_method(&method), &url)
            .headers(header_map)
            .body(body.to_vec())
            .build()
        {
            Ok(req) => req,
            Err(e) => {
                eprintln!("[Proxy] Failed to build request: {}", e);
                let reply = warp::reply::with_status(
                    format!("Failed to build request: {}", e),
                    warp::http::StatusCode::INTERNAL_SERVER_ERROR,
                );
                return Ok(reply.into_response());
            }
        };

        // 图片共用本地代理连接。超时需覆盖重定向和正文，不能只等到响应头。
        if let Some(deadline) = image_deadline {
            *reqwest_request.timeout_mut() =
                Some(deadline.saturating_duration_since(Instant::now()));
        }

        // Execute request with timeout
        let response = match execute_request_with_timeout(client, reqwest_request).await {
            Ok(Some(res)) => res,
            Ok(None) => {
                eprintln!("[Proxy] Request timeout");
                let reply = warp::reply::with_status(
                    "Request timeout".to_string(),
                    warp::http::StatusCode::REQUEST_TIMEOUT,
                );
                return Ok(reply.into_response());
            }
            Err(e) => {
                eprintln!("[Proxy] Request failed: {}", e);
                let reply = warp::reply::with_status(
                    format!("Request failed: {}", e),
                    warp::http::StatusCode::BAD_GATEWAY,
                );
                return Ok(reply.into_response());
            }
        };

        let response_headers = response.headers().clone();
        let response_status = warp::http::StatusCode::from_u16(response.status().as_u16())
            .unwrap_or(warp::http::StatusCode::INTERNAL_SERVER_ERROR);

        // Handle redirects
        if response_status.is_redirection() {
            if let Some(location) = response_headers.get(reqwest::header::LOCATION) {
                if let Ok(redirect_url) = location.to_str() {
                    return handle_proxy_request_with_redirect(
                        headers_part,
                        redirect_url.to_string(),
                        params,
                        method,
                        warp::http::HeaderMap::new(),
                        warp::hyper::body::Bytes::new(),
                        redirect_count + 1,
                        image_deadline,
                    )
                    .await;
                }
            }
        }

        #[cfg(debug_assertions)]
        println!(
            "[Proxy] Response: status={}, streaming body",
            response_status
        );

        // Stream response body
        let response_body = response.bytes_stream();

        // Create streaming response
        let body = warp::hyper::Body::wrap_stream(response_body);
        let mut reply = warp::http::Response::new(body);
        *reply.status_mut() = response_status;
        *reply.headers_mut() = remove_hop_headers(&convert_to_wrap_headers(response_headers));

        Ok(reply)
    })
}

/// Execute request with timeout support
async fn execute_request_with_timeout(
    client: reqwest::Client,
    request: reqwest::Request,
) -> Result<Option<reqwest::Response>, reqwest::Error> {
    tokio::select! {
        result = client.execute(request) => result.map(Some),
        _ = tokio::time::sleep(Duration::from_secs(REQUEST_TIMEOUT_SECS)) => Ok(None),
    }
}

// Helper: Convert reqwest headers to warp headers
fn convert_to_wrap_headers(headers: reqwest::header::HeaderMap) -> warp::http::HeaderMap {
    let mut warp_headers = warp::http::HeaderMap::new();
    for (name, value) in headers.iter() {
        if let (Ok(warp_name), Ok(warp_value)) = (
            WarpHeaderName::from_bytes(name.as_str().as_bytes()),
            warp::http::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            warp_headers.insert(warp_name, warp_value);
        }
    }
    warp_headers
}

// Helper: Convert warp headers to reqwest headers
fn convert_to_reqwest_headers(headers: warp::http::HeaderMap) -> reqwest::header::HeaderMap {
    let mut reqwest_headers = reqwest::header::HeaderMap::new();
    for (name, value) in headers.iter() {
        if let (Ok(req_name), Ok(req_value)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            reqwest_headers.insert(req_name, req_value);
        }
    }
    reqwest_headers
}

// Helper: Convert warp HTTP method to reqwest method
fn convert_to_reqwest_method(method: &warp::http::Method) -> reqwest::Method {
    match *method {
        warp::http::Method::GET => reqwest::Method::GET,
        warp::http::Method::POST => reqwest::Method::POST,
        warp::http::Method::PUT => reqwest::Method::PUT,
        warp::http::Method::DELETE => reqwest::Method::DELETE,
        warp::http::Method::PATCH => reqwest::Method::PATCH,
        warp::http::Method::HEAD => reqwest::Method::HEAD,
        warp::http::Method::OPTIONS => reqwest::Method::OPTIONS,
        _ => reqwest::Method::GET,
    }
}

fn get_m3u8_http_client() -> reqwest::Client {
    static CLIENT: once_cell::sync::Lazy<reqwest::Client> = once_cell::sync::Lazy::new(|| {
        let mut headers = reqwest::header::HeaderMap::new();

        // Set default User-Agent for M3U8 requests (PotPlayer compatible)
        headers.insert(
            reqwest::header::USER_AGENT,
            reqwest::header::HeaderValue::from_static(
                "(Windows NT 10.0; WOW64) PotPlayer/25.06.25",
            ),
        );

        headers.insert(
            reqwest::header::ACCEPT,
            reqwest::header::HeaderValue::from_static("*/*"),
        );

        reqwest::Client::builder()
            .default_headers(headers)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
            .http1_title_case_headers()
            .build()
            .expect("Failed to build M3U8 HTTP client")
    });
    CLIENT.clone()
}

fn get_proxy_http_client() -> reqwest::Client {
    static CLIENT: once_cell::sync::Lazy<reqwest::Client> = once_cell::sync::Lazy::new(|| {
        let mut headers = reqwest::header::HeaderMap::new();
        // Set default headers for proxy requests (Chrome compatible)
        headers.insert(
            reqwest::header::USER_AGENT,
            reqwest::header::HeaderValue::from_static(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
            ),
        );

        headers.insert(
            reqwest::header::ACCEPT,
            reqwest::header::HeaderValue::from_static("*/*"),
        );

        headers.insert(
            reqwest::header::ACCEPT_ENCODING,
            reqwest::header::HeaderValue::from_static("gzip, deflate, br, zstd"),
        );

        headers.insert(
            reqwest::header::ACCEPT_LANGUAGE,
            reqwest::header::HeaderValue::from_static("zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7"),
        );

        headers.insert(
            reqwest::header::UPGRADE_INSECURE_REQUESTS,
            reqwest::header::HeaderValue::from_static("1"),
        );

        reqwest::Client::builder()
            .default_headers(headers)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
            .danger_accept_invalid_certs(true)
            .danger_accept_invalid_hostnames(true)
            .build()
            .expect("Failed to build proxy HTTP client")
    });
    CLIENT.clone()
}

/// Encode headers into a URL path segment.
/// Uses JSON so values may contain commas (e.g. User-Agent `(KHTML, like Gecko)`).
fn encode_headers_to_string(headers: &HashMap<String, String>) -> String {
    if headers.is_empty() {
        return encode("_").into_owned();
    }

    let headers_str = serde_json::to_string(headers).unwrap_or_else(|_| "{}".to_string());
    encode(&headers_str).into_owned()
}

#[tauri::command]
pub(crate) async fn get_m3u8_url(
    original_url: String,
    headers: HashMap<String, String>,
) -> Result<String, String> {
    let port = ACTUAL_PORT.load(Ordering::SeqCst);
    let encoded_url = encode(&original_url);
    let headers_part = encode_headers_to_string(&headers);

    #[cfg(debug_assertions)]
    println!(
        "[M3U8 URL] original={}, encoded={}",
        &original_url, &encoded_url
    );

    Ok(format!(
        "{}:{}/m3u8/{}/{}",
        HOST, port, headers_part, encoded_url
    ))
}

#[tauri::command]
pub(crate) fn get_proxy_url(
    original_url: String,
    headers: HashMap<String, String>,
) -> Result<String, String> {
    let port = ACTUAL_PORT.load(Ordering::SeqCst);
    let encoded_url = encode(&original_url);
    let headers_part = encode_headers_to_string(&headers);

    #[cfg(debug_assertions)]
    println!(
        "[Proxy URL] original={}, encoded={}",
        &original_url, &encoded_url
    );

    Ok(format!(
        "{}:{}/proxy/{}/{}",
        HOST, port, headers_part, encoded_url
    ))
}

fn find_available_port(bind_host: &str, start_port: u16) -> Option<u16> {
    (start_port..=start_port + PORT_SCAN_RANGE)
        .find(|port| TcpListener::bind((bind_host, *port)).is_ok())
}

fn build_proxy_cors() -> warp::cors::Builder {
    warp::cors()
        .allow_any_origin()
        .allow_methods(vec!["GET", "POST", "PUT", "DELETE", "OPTIONS"])
        .allow_headers(vec![
            "Content-Type",
            "Range",
            "User-Agent",
            "Referer",
            "Origin",
            "Accept",
        ])
        .expose_headers(vec!["Content-Length", "Content-Range", "Accept-Ranges"])
}

fn build_proxy_routers(
    cors: warp::cors::Builder,
) -> impl warp::Filter<Extract = impl warp::Reply> + Clone {
    let m3u8_proxy_router = warp::path!("m3u8" / String / String)
        .and(warp::header::headers_cloned())
        .and_then(
            |headers_part: String, url: String, headers: warp::http::HeaderMap| async move {
                let decoded = decode(&url).expect("UTF-8");
                get_m3u8_content_async(headers_part, decoded.to_string(), headers).await
            },
        );

    let ts_proxy_router = warp::path!("ts" / String / String)
        .and(warp::header::headers_cloned())
        .and_then(
            |headers_part: String, url: String, headers: warp::http::HeaderMap| async move {
                let decoded = decode(&url).expect("UTF-8");
                get_ts_content_async(headers_part, decoded.to_string(), headers).await
            },
        );

    let proxy = warp::path!("proxy" / String / String)
        .and(
            warp::query::raw()
                .map(Some)
                .or(warp::any().map(|| None))
                .unify(),
        )
        .and(warp::method())
        .and(warp::header::headers_cloned())
        .and(warp::body::bytes())
        .and_then(
            |headers_part: String,
             encoded_url: String,
             params: Option<String>,
             method: warp::http::Method,
             headers: warp::http::HeaderMap,
             body: warp::hyper::body::Bytes| async move {
                handle_proxy_request(&headers_part, &encoded_url, params, method, headers, body)
                    .await
            },
        );

    m3u8_proxy_router
        .or(ts_proxy_router)
        .or(proxy)
        .with(cors.build())
}

fn ensure_cast_proxy_server() -> Result<u16, String> {
    let existing = CAST_ACTUAL_PORT.load(Ordering::SeqCst);
    if existing > 0 {
        return Ok(existing);
    }

    let port = find_available_port("0.0.0.0", CAST_DEFAULT_START_PORT).ok_or_else(|| {
        format!(
            "No available cast proxy port found in range {}-{}",
            CAST_DEFAULT_START_PORT,
            CAST_DEFAULT_START_PORT + PORT_SCAN_RANGE
        )
    })?;

    CAST_ACTUAL_PORT.store(port, Ordering::SeqCst);
    println!("[Cast Proxy Server] Starting on 0.0.0.0:{}", port);

    let routers = build_proxy_routers(build_proxy_cors());
    tauri::async_runtime::spawn(warp::serve(routers).run(([0, 0, 0, 0], port)));

    Ok(port)
}

pub(crate) fn start_proxy_server() -> std::io::Result<()> {
    let port = find_available_port("127.0.0.1", DEFAULT_START_PORT).ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::AddrInUse,
            format!(
                "No available port found in range {}-{}",
                DEFAULT_START_PORT,
                DEFAULT_START_PORT + PORT_SCAN_RANGE
            ),
        )
    })?;

    ACTUAL_PORT.store(port, Ordering::SeqCst);

    println!("[Proxy Server] Starting on port {}", port);

    let routers = build_proxy_routers(build_proxy_cors());
    tauri::async_runtime::spawn(warp::serve(routers).run(([127, 0, 0, 1], port)));

    Ok(())
}

#[tauri::command]
pub(crate) fn start_cast_proxy_server() -> Result<u16, String> {
    ensure_cast_proxy_server()
}

#[tauri::command]
pub(crate) fn stop_cast_proxy_server() -> Result<(), String> {
    CAST_ACTUAL_PORT.store(0, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub(crate) fn get_cast_m3u8_url(
    original_url: String,
    headers: HashMap<String, String>,
) -> Result<String, String> {
    let port = ensure_cast_proxy_server()?;
    let encoded_url = encode(&original_url);
    let headers_part = encode_headers_to_string(&headers);

    Ok(format!(
        "http://{}:{}/m3u8/{}/{}",
        LAN_HOST_PLACEHOLDER, port, headers_part, encoded_url
    ))
}

#[tauri::command]
pub(crate) fn get_cast_proxy_url(
    original_url: String,
    headers: HashMap<String, String>,
) -> Result<String, String> {
    let port = ensure_cast_proxy_server()?;
    let encoded_url = encode(&original_url);
    let headers_part = encode_headers_to_string(&headers);

    Ok(format!(
        "http://{}:{}/proxy/{}/{}",
        LAN_HOST_PLACEHOLDER, port, headers_part, encoded_url
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_timeout_excludes_media_streams() {
        let mut headers = warp::http::HeaderMap::new();
        headers.insert("accept", "*/*".parse().unwrap());
        assert!(!is_image_request(&headers));
        headers.insert("sec-fetch-dest", "image".parse().unwrap());
        assert!(is_image_request(&headers));
        headers.insert("sec-fetch-dest", "video".parse().unwrap());
        assert!(!is_image_request(&headers));
        headers.remove("sec-fetch-dest");
        headers.insert("accept", "image/webp,image/*,*/*;q=0.8".parse().unwrap());
        assert!(is_image_request(&headers));
    }

    #[tokio::test]
    async fn image_deadline_stops_a_stalled_body_after_headers() {
        use warp::hyper::{body::to_bytes, Body};

        let stalled = warp::any().map(|| {
            let stream = futures_util::stream::pending::<Result<Vec<u8>, Infallible>>();
            warp::http::Response::new(Body::wrap_stream(stream))
        });
        let (addr, server) = warp::serve(stalled).bind_ephemeral(([127, 0, 0, 1], 0));
        let server = tokio::spawn(server);
        let response = handle_proxy_request_with_redirect(
            "_".into(),
            encode(&format!("http://{addr}/cover")).into_owned(),
            None,
            warp::http::Method::GET,
            warp::http::HeaderMap::new(),
            Default::default(),
            0,
            Some(Instant::now() + Duration::from_secs(1)),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), 200);
        let result = tokio::time::timeout(Duration::from_secs(3), to_bytes(response.into_body()))
            .await
            .expect("stalled image should release its connection");
        server.abort();
        assert!(result.is_err());
    }

    #[test]
    fn encode_decode_preserves_ua_with_comma() {
        let mut headers = HashMap::new();
        headers.insert(
            "User-Agent".to_string(),
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".to_string(),
        );
        headers.insert("Referer".to_string(), "https://www.antbyw.com/".to_string());

        let encoded = encode_headers_to_string(&headers);
        let parsed = parse_encoded_headers(&encoded);

        assert_eq!(
            parsed.get("user-agent").and_then(|v| v.to_str().ok()),
            Some(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            )
        );
        assert_eq!(
            parsed.get("referer").and_then(|v| v.to_str().ok()),
            Some("https://www.antbyw.com/")
        );
    }

    #[test]
    fn parse_legacy_comma_format_still_works_without_commas_in_values() {
        let legacy = encode("Referer:https://example.com/,User-Agent:MyBot/1.0");
        let parsed = parse_encoded_headers(&legacy);
        assert_eq!(
            parsed.get("referer").and_then(|v| v.to_str().ok()),
            Some("https://example.com/")
        );
        assert_eq!(
            parsed.get("user-agent").and_then(|v| v.to_str().ok()),
            Some("MyBot/1.0")
        );
    }

    #[test]
    fn empty_headers_encode_as_placeholder() {
        let encoded = encode_headers_to_string(&HashMap::new());
        assert!(parse_encoded_headers(&encoded).is_empty());
    }
}
