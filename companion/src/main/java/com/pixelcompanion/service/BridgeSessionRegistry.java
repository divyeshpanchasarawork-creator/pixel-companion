package com.pixelcompanion.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.model.Action;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

@Component
public class BridgeSessionRegistry {

    private final ObjectMapper objectMapper;
    private final AtomicReference<WebSocketSession> session = new AtomicReference<>();
    private final AtomicReference<Instant> lastSeen = new AtomicReference<>();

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
        session.compareAndSet(webSocketSession, null);
    }

    public boolean hasActiveSession() {
        WebSocketSession current = session.get();
        return current != null && current.isOpen();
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
            throw new IllegalStateException("YouTube Music bridge is not connected");
        }
        try {
            Map<String, Object> message = Map.of(
                    "type", "BRIDGE_COMMAND",
                    "requestId", requestId,
                    "action", action.name()
            );
            synchronized (current) {
                current.sendMessage(new TextMessage(objectMapper.writeValueAsString(message)));
            }
        } catch (IOException e) {
            throw new IllegalStateException("Failed to send command to YouTube Music bridge", e);
        }
    }
}
