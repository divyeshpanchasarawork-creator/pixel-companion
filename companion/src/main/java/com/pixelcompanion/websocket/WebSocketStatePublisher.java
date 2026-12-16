package com.pixelcompanion.websocket;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.model.ProtocolEnvelope;
import com.pixelcompanion.service.StatePublisher;
import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
public class WebSocketStatePublisher implements StatePublisher {

    private final WebSocketSessionRegistry registry;
    private final ObjectMapper objectMapper;

    public WebSocketStatePublisher(WebSocketSessionRegistry registry, ObjectMapper objectMapper) {
        this.registry = registry;
        this.objectMapper = objectMapper;
    }

    @Override
    public void publish(String deviceId, com.pixelcompanion.model.MessageType type, String requestId, Instant timestamp, Object payload) {
        registry.sendToDevice(deviceId, ProtocolEnvelope.of(type, deviceId, requestId, timestamp, objectMapper.valueToTree(payload)));
    }
}
