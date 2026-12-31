package com.pixelcompanion;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.CommandRequest;
import com.pixelcompanion.model.MessageType;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.ProtocolEnvelope;
import com.pixelcompanion.model.RegisterPayload;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "pixelcompanion.music.provider=youtube-music-bridge")
class BridgeIntegrationTest {

    @LocalServerPort
    private int port;

    @Autowired
    private TestRestTemplate rest;

    @Autowired
    private ObjectMapper objectMapper;

    @Test
    void controlledTabOnlyStateDoesNotOverwritePlaybackSnapshot() throws Exception {
        WebSocketSession bridge = new StandardWebSocketClient().execute(new TextWebSocketHandler() {
        }, "ws://localhost:" + port + "/ws/bridge/youtube-music").get(5, TimeUnit.SECONDS);

        Map<String, Object> state = Map.of(
                "protocolVersion", 1,
                "type", "BRIDGE_STATE",
                "stateSeq", 1,
                "payload", Map.of(
                        "id", "yt-tab-test",
                        "title", "Tab Ownership Test",
                        "artist", "YT Artist",
                        "playbackState", "PLAYING"
                )
        );
        bridge.sendMessage(new TextMessage(objectMapper.writeValueAsString(state)));
        awaitNowPlaying("Tab Ownership Test");

        bridge.sendMessage(new TextMessage("""
                {"protocolVersion":1,"type":"BRIDGE_STATE","stateSeq":2,"payload":null,"controlledTab":{"id":"4242","title":"Second Tab","auto":false},"reason":"no-state"}
                """));

        ResponseEntity<PlaybackSnapshot> response = rest.getForEntity("/api/v1/now-playing", PlaybackSnapshot.class);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("Tab Ownership Test", response.getBody().song().title());

        bridge.close();
    }

    @Test
    void bridgeStateUpdatesNowPlayingAndCommandsAreForwarded() throws Exception {
        LinkedBlockingQueue<String> bridgeMessages = new LinkedBlockingQueue<>();
        WebSocketSession bridge = new StandardWebSocketClient().execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession session, TextMessage message) {
                bridgeMessages.add(message.getPayload());
            }
        }, "ws://localhost:" + port + "/ws/bridge/youtube-music").get(5, TimeUnit.SECONDS);

        Map<String, Object> state = Map.of(
                "protocolVersion", 1,
                "type", "BRIDGE_STATE",
                "stateSeq", 1,
                "payload", Map.of(
                        "id", "yt-1",
                        "title", "Lofi Test",
                        "artist", "YT Artist",
                        "album", "YT Album",
                        "artworkUrl", "https://example.test/art.jpg",
                        "durationSeconds", 200,
                        "positionSeconds", 12,
                        "volume", 42,
                        "playbackState", "PLAYING"
                )
        );
        bridge.sendMessage(new TextMessage(objectMapper.writeValueAsString(state)));

        PlaybackSnapshot snapshot = awaitNowPlaying("Lofi Test");
        assertEquals("YT Artist", snapshot.song().artist());
        assertEquals(42, snapshot.volume());

        LinkedBlockingQueue<String> deviceMessages = new LinkedBlockingQueue<>();
        WebSocketSession device = new StandardWebSocketClient().execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession session, TextMessage message) {
                deviceMessages.add(message.getPayload());
            }
        }, "ws://localhost:" + port + "/ws/pixelpod").get(5, TimeUnit.SECONDS);

        ProtocolEnvelope register = ProtocolEnvelope.of(MessageType.REGISTER, "pixelcompanion-01", "r1", Instant.now(),
                objectMapper.valueToTree(new RegisterPayload("SIMULATED", "test", "test")));
        device.sendMessage(new TextMessage(objectMapper.writeValueAsString(register)));
        awaitDeviceType(deviceMessages, MessageType.REGISTER_ACK);

        ResponseEntity<PlaybackSnapshot> commandResponse = rest.postForEntity("/api/v1/commands",
                new CommandRequest(1, "pixelcompanion-01", Action.NEXT, UUID.randomUUID().toString()), PlaybackSnapshot.class);
        assertEquals(HttpStatus.OK, commandResponse.getStatusCode());
        assertNotNull(commandResponse.getBody());

        JsonNode command = awaitBridgeType(bridgeMessages, "BRIDGE_COMMAND");
        assertEquals("NEXT", command.path("action").asText());

        device.close();
        bridge.close();
    }

    private PlaybackSnapshot awaitNowPlaying(String title) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            ResponseEntity<PlaybackSnapshot> response = rest.getForEntity("/api/v1/now-playing", PlaybackSnapshot.class);
            if (response.getStatusCode() == HttpStatus.OK && response.getBody() != null
                    && title.equals(response.getBody().song().title())) {
                return response.getBody();
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Timed out waiting for now playing title " + title);
    }

    private void awaitDeviceType(LinkedBlockingQueue<String> messages, MessageType type) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            String raw = messages.poll(100, TimeUnit.MILLISECONDS);
            if (raw == null) continue;
            ProtocolEnvelope env = objectMapper.readValue(raw, ProtocolEnvelope.class);
            if (env.type() == type) return;
        }
        throw new AssertionError("Timed out waiting for " + type);
    }

    private JsonNode awaitBridgeType(LinkedBlockingQueue<String> messages, String type) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            String raw = messages.poll(100, TimeUnit.MILLISECONDS);
            if (raw == null) continue;
            JsonNode node = objectMapper.readTree(raw);
            if (type.equals(node.path("type").asText())) return node;
        }
        throw new AssertionError("Timed out waiting for bridge message " + type);
    }
}
