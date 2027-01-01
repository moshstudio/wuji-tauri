use tauri::{command, AppHandle, Runtime};

use crate::models::*;
use crate::MywebviewExt;
use crate::Result;

#[command]
pub(crate) async fn ping<R: Runtime>(
    app: AppHandle<R>,
    payload: PingRequest,
) -> Result<PingResponse> {
    app.mywebview().ping(payload)
}

#[command]
pub(crate) async fn fetch<R: Runtime>(
    app: AppHandle<R>,
    payload: FetchRequest,
) -> Result<FetchResponse> {
    app.mywebview().fetch(payload).await
}

#[command]
pub(crate) async fn shutdown<R: Runtime>(_app: AppHandle<R>) {
    #[cfg(desktop)]
    _app.mywebview().shutdown();
}
