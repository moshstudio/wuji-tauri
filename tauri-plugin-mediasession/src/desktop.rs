use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::*;
#[cfg(windows)]
use tauri::Manager;

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<Mediasession<R>> {
    Ok(Mediasession(app.clone()))
}

/// Access to the mediasession APIs.
pub struct Mediasession<R: Runtime>(AppHandle<R>);

impl<R: Runtime> Mediasession<R> {
    #[cfg(windows)]
    fn controls(&self) -> crate::Result<tauri::State<'_, crate::smtc::Session>> {
        self.0
            .try_state()
            .ok_or_else(|| std::io::Error::other("Windows media controls unavailable").into())
    }

    pub fn set_metadata(&self, _payload: PlayMusicItemRequest) -> crate::Result<BooleanResponse> {
        #[cfg(windows)]
        self.controls()?.metadata(_payload)?;
        Ok(BooleanResponse { value: Some(true) })
    }
    pub fn set_playback_state(
        &self,
        _payload: PlaybackStateRequest,
    ) -> crate::Result<BooleanResponse> {
        #[cfg(windows)]
        self.controls()?.playback_state(_payload)?;
        Ok(BooleanResponse { value: Some(true) })
    }
    pub fn set_position_state(
        &self,
        _payload: PositionStateRequest,
    ) -> crate::Result<BooleanResponse> {
        Ok(BooleanResponse { value: Some(true) })
    }
}
