package com.pixelcompanion.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.CommandAckPayload;
import com.pixelcompanion.model.ControlledTabPayload;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

@Component
public class BridgeSessionRegistry {

    private static final Duration SESSION_STALE_AFTER = Duration.ofSeconds(45);

    private final ObjectMapper objectMapper;
    private final AtomicReference<WebSocketSession> session = new AtomicReference<>();
    private final AtomicReference<Instant> lastSeen = new AtomicReference<>();
    private final AtomicReference<ControlledTabPayload> controlledTab = new AtomicReference<>();
    private final AtomicReference<CommandAckPayload> lastAck = new AtomicReference<>();
    private final Map<String, Action> pendingCommands = new ConcurrentHashMap<>();

    public BridgeSessionRegistry(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void register(WebSocketSession webSocketSession) {
        WebSocketSession previous = session.getAndSet(webSocketSession);
        lastSeen.set(Instant.now());
        if (previous != null && previous.isOpen() && previous != webSocketSession) {
            try {
                previous.close();
            } catch (IOException ignored) {
            }
        }
    }

    public void remove(WebSocketSession webSocketSession) {
        if (session.compareAndSet(webSocketSession, null)) {
            controlledTab.set(null);
            lastAck.set(null);
            pendingCommands.clear();
        }
    }

    public void setControlledTab(String id, String title, boolean auto) {
        if ((id == null || id.isBlank()) && (title == null || title.isBlank())) {
            controlledTab.set(null);
            return;
        }
        controlledTab.set(new ControlledTabPayload(id, title, auto));
    }

    public ControlledTabPayload controlledTab() {
        return controlledTab.get();
    }

    public boolean hasActiveSession() {
        WebSocketSession current = session.get();
        if (current == null) return false;
        if (!current.isOpen()) {
            remove(current);
            return false;
        }
        Instant seen = lastSeen.get();
        if (seen != null && seen.isBefore(Instant.now().minus(SESSION_STALE_AFTER))) {
            // stale session; treat as disconnected so UI/commands don't hang
            try { current.close(); } catch (IOException ignored) {}
            remove(current);
            return false;
        }
        return true;
    }

    public Instant lastSeen() {
        return lastSeen.get();
    }

    public void markSeen() {
        lastSeen.set(Instant.now());
    }

    public void sendCommand(Action action, String requestId) {
        WebSocketSession current = session.get();
        if (current == null || !current.isOpen()) {
            if (current != null && !current.isOpen()) {
                remove(current);
            }
            throw new IllegalStateException("YouTube Music bridge is not connected");
        }
        try {
            pendingCommands.put(requestId, action);
            Map<String, Object> message = Map.of(
                    "type", "BRIDGE_COMMAND",
                    "requestId", requestId,
                    "action", action.name()
            );
            synchronized (current) {
                current.sendMessage(new TextMessage(objectMapper.writeValueAsString(message)));
            }
        } catch (IOException e) {
            pendingCommands.remove(requestId);
            remove(current);
            throw new IllegalStateException("Failed to send command to YouTube Music bridge", e);
        }
    }

    public void recordAck(String requestId, boolean ok, String error) {
        Action action = requestId != null ? pendingCommands.remove(requestId) : null;
        lastAck.set(new CommandAckPayload(action != null ? action.name() : null, ok, error, Instant.now()));
    }

    public CommandAckPayload lastAck() {
        return lastAck.get();
    }
}
