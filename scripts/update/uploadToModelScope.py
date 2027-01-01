"""Prepare Wuji update manifests and publish the public release on ModelScope."""
import argparse
import base64
import hashlib
import json
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
REPO = "moshangstudio/wuji-download"
BRANCH = "master"
BASE = f"https://modelscope.cn/models/{REPO}/resolve/{BRANCH}"
CONFIG = json.loads((HERE.parents[1] / "src-tauri" / "tauri.conf.json").read_bytes())
VERSION = CONFIG["version"]
PREFIX = f"releases/{VERSION}"
EXE = f"{CONFIG['productName']}_{VERSION}_x64-setup.exe"
APKS = {arch: f"wuji-{VERSION}-{arch}.apk" for arch in
        ("universal", "aarch64", "armv7", "i686", "x86_64")}


def manifest(platform, folder, notes):
    path = HERE / f"updater_{platform}.json"
    data = json.loads(path.read_bytes())
    if notes.strip() or data["version"] != VERSION:
        data["notes"] = notes.strip() or f"更新版本 {VERSION}"
        data["pub_date"] = datetime.now().astimezone().isoformat(timespec="seconds")
    data["version"] = VERSION
    if platform == "win":
        signature = folder / (EXE + ".sig")
        if not signature.exists():
            signature = HERE / signature.name
        sig = signature.read_text(encoding="utf-8").strip()
        if not sig:
            raise ValueError("缺少 Windows 更新签名")
        for entry in data["platforms"].values():
            entry.update(signature=sig, url=f"{BASE}/{PREFIX}/{quote(EXE)}")
        files = [EXE]
    else:
        data["platforms"] = {f"android-{arch}": {"url": f"{BASE}/{PREFIX}/{name}"}
                             for arch, name in APKS.items()}
        data["platforms"]["cloudpan"] = data["platforms"]["android-universal"]
        files = list(APKS.values())
    for name in files:
        if not (folder / name).is_file() or not (folder / name).stat().st_size:
            raise FileNotFoundError(folder / name)
    return path, data


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def verify_signature(path, signature):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    key = base64.b64decode(CONFIG["plugins"]["updater"]["pubkey"]).splitlines()[1]
    _, sig, comment, trusted = base64.b64decode(signature).splitlines()
    key, sig = base64.b64decode(key), base64.b64decode(sig)
    if sig[:2] != b"ED" or sig[2:10] != key[2:10]:
        raise ValueError("签名格式或密钥不匹配")
    public = Ed25519PublicKey.from_public_bytes(key[10:])
    public.verify(sig[10:], hashlib.blake2b(path.read_bytes()).digest())
    public.verify(base64.b64decode(trusted), sig[10:] + comment.removeprefix(b"trusted comment: "))


def publish(folder, manifests):
    import requests
    from modelscope_hub import HubApi

    api = HubApi(endpoint="https://www.modelscope.cn")
    # Only send the exact release files, never the whole desktop or scripts directory.
    packages = [folder / name for name in [EXE, *APKS.values()]]
    digests = {p.name: sha256(p) for p in packages}

    def remote_files():
        return {f.path: f.sha256 for f in api.list_repo_files(REPO, "model", revision=BRANCH)}

    def upload(paths, prefix, message):
        with tempfile.TemporaryDirectory() as temp:
            for path in paths:
                shutil.copyfile(path, Path(temp) / path.name)
            api.upload_folder(REPO, "model", temp, revision=BRANCH, path_in_repo=prefix,
                              commit_message=message, use_cache=False, max_workers=3)

    remote = remote_files()
    pending = []
    for path in packages:
        key = f"{PREFIX}/{path.name}"
        if key not in remote:
            pending.append(path)
        elif remote[key] != digests[path.name]:
            raise ValueError(f"已发布的文件与本地不同，请使用新版本号：{key}")
    if pending:
        upload(pending, PREFIX, f"无极 {VERSION} 安装包")
        remote = remote_files()

    # Verify LFS objects and anonymous downloads before switching the two feeds.
    for path in packages:
        key = f"{PREFIX}/{path.name}"
        if remote.get(key) != digests[path.name]:
            raise ValueError(f"远端 SHA-256 校验失败：{key}")
        with requests.get(f"{BASE}/{quote(key)}", headers={"Range": "bytes=0-63"},
                          stream=True, timeout=60) as response, path.open("rb") as local:
            response.raise_for_status()
            if next(response.iter_content(64), None) != local.read(64):
                raise ValueError(f"公开下载校验失败：{key}")
        print(f"校验通过 {key}")

    if any(remote.get(p.name) != sha256(p) for p in manifests):
        upload(manifests, "", f"无极 {VERSION} 更新配置")
    for path in manifests:
        url = f"{BASE}/{path.name}"
        response = requests.get(url, timeout=30)
        response.raise_for_status()
        if response.json() != json.loads(path.read_bytes()):
            raise ValueError(f"公开更新配置与本地不一致：{url}")
        print(f"校验通过 {url}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path.home() / "Desktop" / "wuji_things")
    parser.add_argument("--notes", default="")
    parser.add_argument("--platform", choices=["win", "android"])
    parser.add_argument("--upload", action="store_true", help="将双端安装包和更新配置发布至魔搭")
    args = parser.parse_args()
    if args.platform and args.upload:
        parser.error("发布需要同时校验 Windows 和 Android 安装包")
    platforms = [args.platform] if args.platform else ["win", "android"]
    items = [manifest(p, args.output_dir, args.notes) for p in platforms]
    if args.upload:
        verify_signature(args.output_dir / EXE, items[0][1]["platforms"]["windows-x86_64"]["signature"])
    for path, data in items:
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        print(f"生成 {path.name} {VERSION}")
    if args.upload:
        publish(args.output_dir, [path for path, _ in items])


if __name__ == "__main__":
    main()
