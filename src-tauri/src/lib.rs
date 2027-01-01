// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
use tauri::Manager;
mod cache;
mod download_manager;
mod fetch_plugin;
mod proxy_plugin;
mod websocket_plugin;
#[cfg(all(test, windows))]
mod webview_tests;
use log::LevelFilter;
use tauri_plugin_log::{Target, TargetKind};

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                    Target::new(TargetKind::Webview),
                ])
                .level(LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_os::init())
        .setup(move |app| {
            let handle = app.handle();
            handle.plugin(fetch_plugin::init())?;
            handle.plugin(proxy_plugin::init())?;
            handle.plugin(websocket_plugin::init())?;
            Ok(())
        })
        .plugin(tauri_plugin_mywebview::init())
        .plugin(download_manager::init())
        .plugin(tauri_plugin_commands::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_mediasession::init())
        .plugin(tauri_plugin_cast::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_keep_screen_on::init());

    // 仅在桌面端添加
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                let _ = app
                    .get_webview_window("main")
                    .expect("no main window")
                    .set_focus();
            }))
            .plugin(tauri_plugin_autostart::Builder::new().build())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .invoke_handler(tauri::generate_handler![greet, cache::cache_usage])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
