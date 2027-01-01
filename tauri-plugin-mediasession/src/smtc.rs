use crate::{PlayMusicItemRequest, PlaybackStateRequest};
use base64::{engine::general_purpose::STANDARD, Engine};
use tauri::{Emitter, Manager, Runtime, Window};
use windows::{
    core::{factory, Result, HSTRING},
    Foundation::TypedEventHandler,
    Media::{
        MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls as Controls,
        SystemMediaTransportControlsButton as Button,
        SystemMediaTransportControlsButtonPressedEventArgs as ButtonArgs,
    },
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream, RandomAccessStreamReference},
    Win32::{
        System::WinRT::ISystemMediaTransportControlsInterop,
        UI::Shell::SetCurrentProcessExplicitAppUserModelID,
    },
};

pub struct Session(Controls);

pub fn set_identity(identifier: &str) -> Result<()> {
    // Match the AppUserModelID of the installed Start menu shortcut.
    unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(identifier)) }
}

pub fn attach<R: Runtime>(window: &Window<R>) -> tauri::Result<()> {
    let hwnd = window.hwnd()?;
    let session = create(hwnd, window.app_handle().clone())
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    window.manage(session);
    Ok(())
}

fn create<R: Runtime>(
    hwnd: windows::Win32::Foundation::HWND,
    app: tauri::AppHandle<R>,
) -> Result<Session> {
    let interop = factory::<Controls, ISystemMediaTransportControlsInterop>()?;
    // The main top-level window belongs to this process, unlike the WebView2 player.
    let controls: Controls = unsafe { interop.GetForWindow(hwnd)? };
    controls.SetIsPlayEnabled(true)?;
    controls.SetIsPauseEnabled(true)?;
    controls.SetIsNextEnabled(true)?;
    controls.SetIsPreviousEnabled(true)?;
    controls.ButtonPressed(&TypedEventHandler::<Controls, ButtonArgs>::new(
        move |_, args| {
            if let Some(args) = args.as_ref() {
                let action = match args.Button()? {
                    Button::Play => "play",
                    Button::Pause => "pause",
                    Button::Next => "nexttrack",
                    Button::Previous => "previoustrack",
                    _ => return Ok(()),
                };
                let _ = app.emit_to("main", "mediasession-button", action);
            }
            Ok(())
        },
    ))?;
    Ok(Session(controls))
}

impl Session {
    pub fn playback_state(&self, payload: PlaybackStateRequest) -> Result<()> {
        let status = match payload.state.as_str() {
            "playing" => MediaPlaybackStatus::Playing,
            "paused" => MediaPlaybackStatus::Paused,
            _ => MediaPlaybackStatus::Stopped,
        };
        self.0
            .SetIsEnabled(status != MediaPlaybackStatus::Stopped)?;
        self.0.SetPlaybackStatus(status)
    }

    pub fn metadata(&self, payload: PlayMusicItemRequest) -> Result<()> {
        let updater = self.0.DisplayUpdater()?;
        updater.SetType(MediaPlaybackType::Music)?;
        let music = updater.MusicProperties()?;
        music.SetTitle(&HSTRING::from(payload.title))?;
        music.SetArtist(&HSTRING::from(payload.artist.unwrap_or_default()))?;
        music.SetAlbumTitle(&HSTRING::from(payload.album.unwrap_or_default()))?;
        // Lyric-only updates reuse the current artwork.
        if let Some(data) = payload
            .cover
            .as_deref()
            .and_then(|s| s.split_once(";base64,").map(|(_, data)| data))
        {
            if let Ok(bytes) = STANDARD.decode(data) {
                let stream = InMemoryRandomAccessStream::new()?;
                let writer = DataWriter::CreateDataWriter(&stream)?;
                writer.WriteBytes(&bytes)?;
                writer.StoreAsync()?.join()?;
                writer.DetachStream()?;
                stream.Seek(0)?;
                updater.SetThumbnail(&RandomAccessStreamReference::CreateFromStream(&stream)?)?;
            }
        }
        updater.Update()
    }
}
