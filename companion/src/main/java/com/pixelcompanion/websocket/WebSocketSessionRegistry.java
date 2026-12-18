package com.pixelcompanion.websocket;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.model.ProtocolEnvelope;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class WebSocketSessionRegistry {

    private final ObjectMapper objectMapper;
    private final Set<WebSocketSession> sessions = ConcurrentHashMap.newKeySet();
    private final Map<String, Set<WebSocketSession>> sessionsByDevice = new ConcurrentHashMap<>();

    public WebSocketSessionRegistry(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void associate(String deviceId, WebSocketSession session) {
        sessions.add(session);
        sessionsByDevice.forEach((id, deviceSessions) -> {
            if (!id.equals(deviceId)) {
                deviceSessions.remove(session);
            }
        });
        sessionsByDevice.computeIfAbsent(deviceId, ignored -> ConcurrentHashMap.newKeySet()).add(session);
    }

    public void remove(WebSocketSession session) {
        sessions.remove(session);
        sessionsByDevice.values().forEach(deviceSessions -> deviceSessions.remove(session));
        sessionsByDevice.entrySet().removeIf(entry -> entry.getValue().isEmpty());
    }

    public Set<String> devicesFor(WebSocketSession session) {
        return sessionsByDevice.entrySet().stream()
                .filter(entry -> entry.getValue().contains(session))
                .map(Map.Entry::getKey)
                .collect(java.util.stream.Collectors.toSet());
    }

    public boolean hasSessions(String deviceId) {
        Set<WebSocketSession> deviceSessions = sessionsByDevice.get(deviceId);
        return deviceSessions != null && !deviceSessions.isEmpty();
    }

    public void sendToSession(WebSocketSession session, ProtocolEnvelope envelope) {
        send(session, envelope);
    }

    public void sendToDevice(String deviceId, ProtocolEnvelope envelope) {
        Set<WebSocketSession> deviceSessions = sessionsByDevice.get(deviceId);
        if (deviceSessions == null || deviceSessions.isEmpty()) {
            sendToAll(envelope);
            return;
        }
        deviceSessions.forEach(session -> send(session, envelope));
    }

    public void sendToAll(ProtocolEnvelope envelope) {
        sessions.forEach(session -> send(session, envelope));
    }

    private void send(WebSocketSession session, ProtocolEnvelope envelope) {
        if (session == null) {
            return;
        }
        if (!session.isOpen()) {
            remove(session);
            return;
        }
        synchronized (session) {
            if (!session.isOpen()) {
                remove(session);
                return;
            }
            try {
                session.sendMessage(new TextMessage(objectMapper.writeValueAsString(envelope)));
            } catch (IOException | IllegalStateException exception) {
                remove(session);
                try {
                    if (session.isOpen()) session.close();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
