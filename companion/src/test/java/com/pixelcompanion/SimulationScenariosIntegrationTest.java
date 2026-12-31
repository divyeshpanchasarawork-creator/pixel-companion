package com.pixelcompanion;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.device.DeviceRegistry;
import com.pixelcompanion.model.AckPayload;
import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.ApiError;
import com.pixelcompanion.model.CommandRequest;
import com.pixelcompanion.model.ConnectionState;
import com.pixelcompanion.model.DevicePayload;
import com.pixelcompanion.model.DeviceType;
import com.pixelcompanion.model.ErrorPayload;
import com.pixelcompanion.model.MessageType;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.ProtocolEnvelope;
import com.pixelcompanion.model.RegisterPayload;
import com.pixelcompanion.model.StatusResponse;
import com.pixelcompanion.music.SimulatedMusicProvider;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.net.ServerSocket;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SimulationScenariosIntegrationTest {

    private static final long TIMEOUT_SECONDS = 5;

    @LocalServerPort
    private int port;

    @Autowired
    private TestRestTemplate rest;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private SimulatedMusicProvider musicProvider;

    @Autowired
    private DeviceRegistry deviceRegistry;

    @Autowired
    private com.pixelcompanion.service.PixelCompanionService pixelCompanionService;

    private final LinkedBlockingQueue<String> inbound = new LinkedBlockingQueue<>();
    private final List<WebSocketSession> sessions = new ArrayList<>();

    @BeforeEach
    void setUp() {
        inbound.clear();
        sessions.clear();
        musicProvider.reset();
        deviceRegistry.clear();
    }

    @AfterEach
    void tearDown() {
        for (WebSocketSession session : sessions) {
            try {
                session.close();
            } catch (Exception ignored) {
            }
        }
    }

    @Test
    void heartbeatTimeoutAllowsMissedIntervals() {
        assertTrue(pixelCompanionService.heartbeatTimeout().toSeconds() >= 30,
                "heartbeat timeout must tolerate multiple missed 15s heartbeats");
    }

    @Test
    void scenario01DeviceConnects() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-connect", DeviceType.SIMULATED);

        StatusResponse status = status("dev-connect");
        assertEquals(ConnectionState.CONNECTED, status.device().state());
        assertEquals(DeviceType.SIMULATED, status.device().clientType());
        assertEquals(1, status.connectedDevices());
    }

    @Test
    void scenario02DeviceDisconnects() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-disconnect", DeviceType.SIMULATED);

        sendWs(session, MessageType.UNREGISTER, "dev-disconnect", Map.of());
        DevicePayload device = awaitDeviceState("dev-disconnect", ConnectionState.DISCONNECTED);

        assertEquals(ConnectionState.DISCONNECTED, device.state());
        assertEquals(ConnectionState.DISCONNECTED, status("dev-disconnect").device().state());
    }

    @Test
    void scenario03DeviceReconnects() throws Exception {
        WebSocketSession first = openSession();
        register(first, "dev-reconnect", DeviceType.SIMULATED);
        first.close();
        awaitStatusState("dev-reconnect", ConnectionState.DISCONNECTED);

        WebSocketSession second = openSession();
        register(second, "dev-reconnect", DeviceType.SIMULATED);
        sendWs(second, MessageType.RESYNC, "dev-reconnect", Map.of());

        await(MessageType.STATE_UPDATE, "dev-reconnect");
        assertEquals(ConnectionState.CONNECTED, status("dev-reconnect").device().state());
    }

    @Test
    void scenario04NextTrack() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-next", DeviceType.SIMULATED);
        String before = nowPlaying().song().id();

        PlaybackSnapshot after = command("dev-next", Action.NEXT);

        assertNotEquals(before, after.song().id());
        awaitStateWithSong(after.song().id());
    }

    @Test
    void scenario05PreviousTrack() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-previous", DeviceType.SIMULATED);
        String original = nowPlaying().song().id();

        command("dev-previous", Action.NEXT);
        PlaybackSnapshot after = command("dev-previous", Action.PREVIOUS);

        assertEquals(original, after.song().id());
    }

    @Test
    void scenario06PlayPause() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-toggle", DeviceType.SIMULATED);

        assertEquals("PLAYING", command("dev-toggle", Action.TOGGLE_PLAY).playbackState().name());
        assertEquals("PAUSED", command("dev-toggle", Action.TOGGLE_PLAY).playbackState().name());
    }

    @Test
    void scenario07VolumeUp() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-volume-up", DeviceType.SIMULATED);

        assertEquals(60, command("dev-volume-up", Action.VOLUME_UP).volume());
        int volume = 0;
        for (int i = 0; i < 10; i += 1) {
            volume = command("dev-volume-up", Action.VOLUME_UP).volume();
        }
        assertEquals(100, volume);
    }

    @Test
    void scenario08VolumeDown() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-volume-down", DeviceType.SIMULATED);

        assertEquals(40, command("dev-volume-down", Action.VOLUME_DOWN).volume());
        int volume = 100;
        for (int i = 0; i < 12; i += 1) {
            volume = command("dev-volume-down", Action.VOLUME_DOWN).volume();
        }
        assertEquals(0, volume);
    }

    @Test
    void scenario09ServerUnavailable() throws Exception {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }

        RestTemplate restTemplate = new RestTemplate();
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(500);
        factory.setReadTimeout(500);
        restTemplate.setRequestFactory(factory);

        assertThrows(ResourceAccessException.class,
                () -> restTemplate.getForEntity("http://localhost:" + closedPort + "/api/v1/status", String.class));
    }

    @Test
    void scenario10WebSocketInterruption() throws Exception {
        WebSocketSession first = openSession();
        register(first, "dev-ws-drop", DeviceType.SIMULATED);
        first.close();
        awaitStatusState("dev-ws-drop", ConnectionState.DISCONNECTED);

        WebSocketSession second = openSession();
        register(second, "dev-ws-drop", DeviceType.SIMULATED);
        sendWs(second, MessageType.RESYNC, "dev-ws-drop", Map.of());

        ProtocolEnvelope state = await(MessageType.STATE_UPDATE, "dev-ws-drop");
        PlaybackSnapshot snapshot = payload(state, PlaybackSnapshot.class);
        assertTrue(snapshot.song().durationSeconds() > 0);
    }

    @Test
    void scenario11PlaybackMetadataUpdate() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-metadata", DeviceType.SIMULATED);

        sendWs(session, MessageType.COMMAND, "dev-metadata", Map.of("action", "NEXT"));
        PlaybackSnapshot snapshot = awaitNowPlayingWithSong("trk-002");

        assertEquals("trk-002", snapshot.song().id());
        assertEquals("Mochi Static", snapshot.song().artist());
        assertEquals("Pocket Frequencies", snapshot.song().album());
    }

    @Test
    void scenario12InvalidCommand() throws Exception {
        WebSocketSession session = openSession();
        register(session, "dev-invalid", DeviceType.SIMULATED);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<ApiError> response = rest.postForEntity(
                "/api/v1/commands",
                new HttpEntity<>("{\"protocolVersion\":1,\"deviceId\":\"dev-invalid\",\"action\":null}", headers),
                ApiError.class
        );
        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertEquals("VALIDATION_FAILED", response.getBody().code());

        sendWs(session, MessageType.COMMAND, "dev-invalid", Map.of("action", "FLY"));
        ErrorPayload error = payload(await(MessageType.ERROR, "dev-invalid"), ErrorPayload.class);
        assertEquals("INVALID_PAYLOAD", error.code());
    }

    @Test
    void studioIsServedFromCompanion() {
        ResponseEntity<String> response = rest.getForEntity("/studio/", String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertTrue(response.getBody().contains("Pixel Companion"));
    }

    private WebSocketSession openSession() throws Exception {
        WebSocketSession session = new StandardWebSocketClient().execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession activeSession, TextMessage message) {
                inbound.add(message.getPayload());
            }
        }, "ws://localhost:" + port + "/ws/pixelpod").get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        sessions.add(session);
        return session;
    }

    private void register(WebSocketSession session, String deviceId, DeviceType type) throws Exception {
        sendWs(session, MessageType.REGISTER, deviceId,
                new RegisterPayload(type.name(), "Integration Test", "test-1"));
        AckPayload ack = payload(await(MessageType.REGISTER_ACK, deviceId), AckPayload.class);
        assertTrue(ack.accepted());
    }

    private void sendWs(WebSocketSession session, MessageType type, String deviceId, Object payload) throws Exception {
        ProtocolEnvelope envelope = ProtocolEnvelope.of(
                type,
                deviceId,
                "req-" + UUID.randomUUID(),
                Instant.now(),
                objectMapper.valueToTree(payload)
        );
        session.sendMessage(new TextMessage(objectMapper.writeValueAsString(envelope)));
    }

    private ProtocolEnvelope await(MessageType type, String deviceId) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
        while (System.nanoTime() < deadline) {
            String raw = inbound.poll(100, TimeUnit.MILLISECONDS);
            if (raw == null) {
                continue;
            }
            ProtocolEnvelope envelope = objectMapper.readValue(raw, ProtocolEnvelope.class);
            if (envelope.type() == type && deviceId.equals(envelope.deviceId())) {
                return envelope;
            }
        }
        throw new AssertionError("Timed out waiting for " + type + " for " + deviceId);
    }

    private DevicePayload awaitStatusState(String deviceId, ConnectionState expectedState) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
        while (System.nanoTime() < deadline) {
            DevicePayload device = status(deviceId).device();
            if (device.state() == expectedState) {
                return device;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Timed out waiting for status " + deviceId + " to be " + expectedState);
    }

    private PlaybackSnapshot awaitNowPlayingWithSong(String songId) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
        while (System.nanoTime() < deadline) {
            String raw = inbound.poll(100, TimeUnit.MILLISECONDS);
            if (raw == null) {
                continue;
            }
            ProtocolEnvelope envelope = objectMapper.readValue(raw, ProtocolEnvelope.class);
            if (envelope.type() != MessageType.NOW_PLAYING_UPDATE) {
                continue;
            }
            PlaybackSnapshot snapshot = payload(envelope, PlaybackSnapshot.class);
            if (songId.equals(snapshot.song().id())) {
                return snapshot;
            }
        }
        throw new AssertionError("Timed out waiting for NOW_PLAYING_UPDATE with song " + songId);
    }

    private DevicePayload awaitDeviceState(String deviceId, ConnectionState expectedState) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
        while (System.nanoTime() < deadline) {
            String raw = inbound.poll(100, TimeUnit.MILLISECONDS);
            if (raw == null) {
                continue;
            }
            ProtocolEnvelope envelope = objectMapper.readValue(raw, ProtocolEnvelope.class);
            if (envelope.type() != MessageType.DEVICE_STATE || !deviceId.equals(envelope.deviceId())) {
                continue;
            }
            DevicePayload device = payload(envelope, DevicePayload.class);
            if (device.state() == expectedState) {
                return device;
            }
        }
        throw new AssertionError("Timed out waiting for device " + deviceId + " to be " + expectedState);
    }

    private ProtocolEnvelope awaitStateWithSong(String songId) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
        while (System.nanoTime() < deadline) {
            String raw = inbound.poll(100, TimeUnit.MILLISECONDS);
            if (raw == null) {
                continue;
            }
            ProtocolEnvelope envelope = objectMapper.readValue(raw, ProtocolEnvelope.class);
            if (envelope.type() != MessageType.STATE_UPDATE) {
                continue;
            }
            PlaybackSnapshot snapshot = payload(envelope, PlaybackSnapshot.class);
            if (songId.equals(snapshot.song().id())) {
                return envelope;
            }
        }
        throw new AssertionError("Timed out waiting for STATE_UPDATE with song " + songId);
    }

    private <T> T payload(ProtocolEnvelope envelope, Class<T> type) throws Exception {
        return objectMapper.treeToValue(envelope.payload(), type);
    }

    private PlaybackSnapshot nowPlaying() {
        ResponseEntity<PlaybackSnapshot> response = rest.getForEntity("/api/v1/now-playing", PlaybackSnapshot.class);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        return response.getBody();
    }

    private PlaybackSnapshot command(String deviceId, Action action) {
        ResponseEntity<PlaybackSnapshot> response = rest.postForEntity(
                "/api/v1/commands",
                new CommandRequest(1, deviceId, action, "req-" + UUID.randomUUID()),
                PlaybackSnapshot.class
        );
        assertEquals(HttpStatus.OK, response.getStatusCode());
        return response.getBody();
    }

    private StatusResponse status(String deviceId) {
        ResponseEntity<StatusResponse> response = rest.getForEntity(
                "/api/v1/status?deviceId={deviceId}", StatusResponse.class, deviceId);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        return response.getBody();
    }
}
