package com.pixelcompanion.websocket;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.PlaybackState;
import com.pixelcompanion.model.SongMetadata;
import com.pixelcompanion.music.BridgeMusicProvider;
import com.pixelcompanion.music.MusicProviderRouter;
import com.pixelcompanion.service.BridgeSessionRegistry;
import com.pixelcompanion.service.PixelCompanionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.time.Clock;
import java.time.Instant;

@Component
public class BridgeWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(BridgeWebSocketHandler.class);

    private final ObjectMapper objectMapper;
    private final BridgeSessionRegistry bridgeSessionRegistry;
    private final BridgeMusicProvider bridgeMusicProvider;
    private final MusicProviderRouter musicProviderRouter;
    private final PixelCompanionService pixelCompanionService;
    private final Clock clock;

    public BridgeWebSocketHandler(
            ObjectMapper objectMapper,
            BridgeSessionRegistry bridgeSessionRegistry,
            BridgeMusicProvider bridgeMusicProvider,
            MusicProviderRouter musicProviderRouter,
            PixelCompanionService pixelCompanionService,
            Clock clock
    ) {
        this.objectMapper = objectMapper;
        this.bridgeSessionRegistry = bridgeSessionRegistry;
        this.bridgeMusicProvider = bridgeMusicProvider;
        this.musicProviderRouter = musicProviderRouter;
        this.pixelCompanionService = pixelCompanionService;
        this.clock = clock;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        bridgeSessionRegistry.register(session);
        bridgeMusicProvider.reset();
        log.info("YouTube Music bridge connected");
        publishBridgeStatus();
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) throws Exception {
        JsonNode root = objectMapper.readTree(message.getPayload());
        if (root.has("protocolVersion") && root.path("protocolVersion").asInt(0) != 1) {
            log.debug("Ignoring bridge message with unsupported protocolVersion");
            return;
        }
        String type = root.path("type").asText();
        bridgeSessionRegistry.markSeen();
        switch (type) {
            case "BRIDGE_HELLO" -> {
                log.info("Bridge hello: {}", root.path("userAgent").asText(""));
            }
            case "BRIDGE_STATE" -> {
                JsonNode payload = root.path("payload");
                if (payload != null && payload.isObject() && !payload.isEmpty()) {
                    PlaybackSnapshot snapshot = toSnapshot(payload);
                    long stateSeq = root.path("stateSeq").asLong(-1L);
                    bridgeMusicProvider.updateFromBridge(snapshot, stateSeq);
                }
                JsonNode tab = root.path("controlledTab");
                if (tab.isObject()) {
                    bridgeSessionRegistry.setControlledTab(text(tab, "id", null), text(tab, "title", "YouTube Music"), tab.path("auto").asBoolean(true));
                } else if (tab.isNull()) {
                    bridgeSessionRegistry.setControlledTab(null, null, true);
                }
                publishBridgeStatus();
            }
            case "BRIDGE_ACK" -> {
                bridgeSessionRegistry.recordAck(root.path("requestId").asText(null), root.path("ok").asBoolean(false), root.path("error").asText(null));
                publishBridgeStatus();
                log.debug("Bridge ack: {}", root.path("requestId").asText());
            }
            case "BRIDGE_PING" -> {
                session.sendMessage(new TextMessage(objectMapper.writeValueAsString(java.util.Map.of("type", "BRIDGE_PONG", "ts", Instant.now(clock).toString()))));
            }
            case "BRIDGE_PONG" -> {
                // keepalive response, lastSeen already updated
            }
            case "BRIDGE_ERROR" -> log.warn("Bridge error: {}", root.path("message").asText());
            default -> log.debug("Ignoring unknown bridge message type: {}", type);
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        bridgeSessionRegistry.remove(session);
        bridgeMusicProvider.reset();
        log.info("YouTube Music bridge disconnected: {}", status);
        publishBridgeStatus();
    }

    private PlaybackSnapshot toSnapshot(JsonNode payload) {
        String title = text(payload, "title", "Unknown title");
        String artist = text(payload, "artist", "Unknown artist");
        String album = text(payload, "album", "YouTube Music");
        String artworkUrl = text(payload, "artworkUrl", "");
        int duration = payload.path("durationSeconds").asInt(0);
        int position = payload.path("positionSeconds").asInt(0);
        int volume = payload.path("volume").asInt(50);
        String id = text(payload, "id", Integer.toHexString((title + "|" + artist).hashCode()));
        String stateText = text(payload, "playbackState", "PAUSED");
        PlaybackState playbackState = "PLAYING".equalsIgnoreCase(stateText) ? PlaybackState.PLAYING : PlaybackState.PAUSED;
        SongMetadata song = new SongMetadata(id, title, artist, album, Math.max(0, duration), artworkUrl, Math.max(0, position));
        return new PlaybackSnapshot(song, playbackState, clamp(volume), Math.max(0, position), Instant.now(clock));
    }

    private String text(JsonNode node, String field, String fallback) {
        JsonNode value = node.path(field);
        if (value.isMissingNode() || value.isNull() || value.asText().isBlank()) {
            return fallback;
        }
        return value.asText();
    }

    private int clamp(int volume) {
        return Math.max(0, Math.min(100, volume));
    }

    private void publishBridgeStatus() {
        if (!"youtube-music-bridge".equalsIgnoreCase(musicProviderRouter.providerName())) return;
        for (String deviceId : pixelCompanionService.connectedDeviceIds()) {
            pixelCompanionService.publishStateForDevice(deviceId);
        }
    }
}
