# Pixel Companion YouTube Music Bridge (Phase 4)

This extension bridges a real `https://music.youtube.com/` tab to the local Pixel Companion companion over `ws://localhost:7123/ws/bridge/youtube-music`.

## Load

1. Start companion in bridge mode:
   - `cd pixelcompanion/companion`
   - `PIXELCOMPANION_MUSIC_PROVIDER=youtube-music-bridge ./mvnw spring-boot:run`
2. Open `chrome://extensions`, enable Developer mode, click **Load unpacked**, select `pixelcompanion/browser-extension/`.
3. Open and sign in to `https://music.youtube.com/` and play a track.
4. Open `http://localhost:7123/studio/` and use Pixel Companion controls.

## Notes

- No YouTube credentials are stored by Pixel Companion.
- The extension reads player state from the YT Music DOM/media element and sends commands by clicking native controls / controlling the media element.
- Real end-to-end verification requires a signed-in YouTube Music session and cannot be fully automated here.
