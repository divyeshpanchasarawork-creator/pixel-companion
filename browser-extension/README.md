# Pixel Companion Bridge

Chrome extension that connects YouTube Music to Pixel Companion on this computer.

By Divyesh Panchasara.

## What it does
- Reads now-playing state from `https://music.youtube.com`
- Sends play/pause/next/previous/volume commands to the YouTube Music tab
- Connects only to a local Pixel Companion bridge URL (`ws://pixelpod.local/ws/bridge/youtube-music`)

## Install (local)
1. Start Pixel Companion in YouTube Music mode:
   ```bash
   PIXELCOMPANION_PROVIDER=youtube-music-bridge ./mvnw -pl companion spring-boot:run
   ```
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select this `browser-extension/` folder.
5. Open `https://music.youtube.com` and play a song.
6. Open Studio: `http://127.0.0.1:7123/studio/`.

## Normal use
- Keep Pixel Companion running.
- Open YouTube Music and play music.
- The extension popup shows connection status and quick links.

## Privacy
- No Google/YouTube credentials are stored.
- No analytics and no remote servers.
- Only the local bridge URL is stored in `chrome.storage.local`.

## Troubleshooting
- **Companion not found:** start Pixel Companion, then click Retry in the extension popup.
- **YouTube Music not open:** open `https://music.youtube.com` and play a track.
- **Wrong port:** open extension Settings and use the default local bridge URL.
