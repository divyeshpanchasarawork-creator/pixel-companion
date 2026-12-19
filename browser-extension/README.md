# Pixel Companion Bridge

Chrome extension that connects YouTube Music to Pixel Pod.

By Divyesh Panchasara.

## What it does
- Reads now-playing state from `https://music.youtube.com`
- Sends play/pause/next/previous/volume commands to the YouTube Music tab
- Connects to a local Pixel Pod bridge URL (default: `ws://pixelpod.local/ws/bridge/youtube-music`)

## Install (unpacked)
1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `browser-extension/` folder.

## Normal use (Pixel Pod product mode)
- Turn Pixel Pod on (same Wi-Fi as this computer).
- Enter the pairing token shown on Pixel Pod's OLED or setup page in extension Settings.
- Open `https://music.youtube.com` and play a song.
- Open Studio: `http://pixelpod.local/studio/`.

## Mac test mode (dev only)
1. Start the local companion:
   ```bash
   PIXELCOMPANION_PROVIDER=youtube-music-bridge ./mvnw -pl companion spring-boot:run
   ```
2. In extension Settings, choose **Use Mac test mode** (`ws://127.0.0.1:7123/ws/bridge/youtube-music`).
3. Open Studio: `http://127.0.0.1:7123/studio/`.

## Privacy
- No Google/YouTube credentials are stored.
- No analytics and no remote servers.
- Only the local bridge URL, pairing token, and optional controlled-tab selection are stored in `chrome.storage.local`.

## Troubleshooting
- **Pixel Pod not found:** make sure Pixel Pod is on and on the same Wi-Fi, then click Retry.
- **Mac test mode:** run `Start Pixel Pod.command` and switch extension Settings to Mac test mode.
- **YouTube Music not open:** open `https://music.youtube.com` and play a track.
