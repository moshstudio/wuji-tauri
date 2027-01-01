use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, RunEvent, Runtime,
};

pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::Mywebview;
#[cfg(mobile)]
use mobile::Mywebview;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`] and [`tauri::Window`] to access the mywebview APIs.
pub trait MywebviewExt<R: Runtime> {
    fn mywebview(&self) -> &Mywebview<R>;
}

impl<R: Runtime, T: Manager<R>> crate::MywebviewExt<R> for T {
    fn mywebview(&self) -> &Mywebview<R> {
        self.state::<Mywebview<R>>().inner()
    }
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mywebview")
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::fetch,
            commands::shutdown
        ])
        .setup(|app, api| {
            #[cfg(mobile)]
            let mywebview = mobile::init(app, api)?;
            #[cfg(desktop)]
            let mywebview = desktop::init(app, api)?;
            app.manage(mywebview);
            Ok(())
        })
        .on_event(|_app, _event| {
            #[cfg(desktop)]
            match _event {
                // CloseRequested 可能被前端拦截并最小化到托盘。
                RunEvent::WindowEvent {
                    label,
                    event: tauri::WindowEvent::Destroyed,
                    ..
                } if label == "main" => _app.mywebview().shutdown(),
                RunEvent::ExitRequested { .. } => _app.mywebview().shutdown(),
                _ => {}
            }
        })
        .build()
}
