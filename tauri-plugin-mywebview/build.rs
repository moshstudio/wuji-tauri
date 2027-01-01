const COMMANDS: &[&str] = &["ping", "fetch", "shutdown"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
