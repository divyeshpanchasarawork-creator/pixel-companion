package com.pixelcompanion.websocket;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pixelcompanion.device.DeviceNotFoundException;
import com.pixelcompanion.model.CommandPayload;
import com.pixelcompanion.model.CommandRequest;
import com.pixelcompanion.model.ErrorPayload;
import com.pixelcompanion.model.MessageType;
import com.pixelcompanion.model.Protocol;
import com.pixelcompanion.model.ProtocolEnvelope;
import com.pixelcompanion.model.RegisterPayload;
import com.pixelcompanion.service.PixelCompanionService;
import com.pixelcompanion.service.ProtocolViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.time.Clock;
import java.time.Instant;
import java.util.Set;

@Component
public class PixelCompanionWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(PixelCompanionWebSocketHandler.class);

    private final ObjectMapper objectMapper;
    private final PixelCompanionService pixelCompanionService;
    private final WebSocketSessionRegistry registry;
    private final Clock clock;

    public PixelCompanionWebSocketHandler(
            ObjectMapper objectMapper,
            PixelCompanionService pixelCompanionService,
            WebSocketSessionRegistry registry,
            Clock clock
    ) {
        this.objectMapper = objectMapper;
        this.pixelCompanionService = pixelCompanionService;
        this.registry = registry;
        this.clock = clock;
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        ProtocolEnvelope envelope;
        try {
            envelope = objectMapper.readValue(message.getPayload(), ProtocolEnvelope.class);
        } catch (Exception exception) {
            sendError(session, null, null, "MALFORMED_MESSAGE", "Message is not valid JSON protocol envelope");
            return;
        }

        if (envelope.protocolVersion() == null || envelope.protocolVersion() != Protocol.VERSION) {
            sendError(session, envelope.deviceId(), envelope.requestId(), "UNSUPPORTED_PROTOCOL",
                    "protocolVersion must be " + Protocol.VERSION);
            return;
        }
        if (envelope.deviceId() == null || envelope.deviceId().isBlank()) {
            sendError(session, null, envelope.requestId(), "INVALID_DEVICE_ID", "deviceId must not be blank");
            return;
        }
        if (envelope.type() == null) {
            sendError(session, envelope.deviceId(), envelope.requestId(), "INVALID_MESSAGE_TYPE", "type is required");
            return;
        }

        try {
            switch (envelope.type()) {
                case REGISTER -> {
                    RegisterPayload payload = requirePayload(envelope, RegisterPayload.class, session);
                    if (payload == null) {
                        return;
                    }
                    registry.associate(envelope.deviceId(), session);
                    pixelCompanionService.register(envelope.deviceId(), envelope.protocolVersion(), payload, envelope.requestId());
                }
                case COMMAND -> {
                    CommandPayload payload = requirePayload(envelope, CommandPayload.class, session);
                    if (payload == null) {
                        return;
                    }
                    registry.associate(envelope.deviceId(), session);
                    pixelCompanionService.handleCommand(new CommandRequest(
                            envelope.protocolVersion(),
                            envelope.deviceId(),
                            payload.action(),
                            envelope.requestId()
                    ));
                }
                case HEARTBEAT -> {
                    registry.associate(envelope.deviceId(), session);
                    pixelCompanionService.heartbeat(envelope.deviceId(), envelope.protocolVersion(), envelope.requestId());
                }
                case UNREGISTER -> {
                    registry.associate(envelope.deviceId(), session);
                    pixelCompanionService.unregister(envelope.deviceId(), envelope.protocolVersion(), envelope.requestId());
                }
                case RESYNC -> {
                    registry.associate(envelope.deviceId(), session);
                    pixelCompanionService.resync(envelope.deviceId(), envelope.protocolVersion(), envelope.requestId());
                }
                case REGISTER_ACK, HEARTBEAT_ACK, STATE_UPDATE, DEVICE_STATE, NOW_PLAYING_UPDATE, ERROR ->
                        sendError(session, envelope.deviceId(), envelope.requestId(), "UNSUPPORTED_MESSAGE_TYPE",
                                "Server does not accept " + envelope.type() + " from devices");
            }
        } catch (DeviceNotFoundException | ProtocolViolationException | IllegalArgumentException exception) {
            sendError(session, envelope.deviceId(), envelope.requestId(), "COMMAND_REJECTED", exception.getMessage());
        } catch (IllegalStateException exception) {
            String code = "Bridge is not connected".equals(exception.getMessage()) ? "BRIDGE_NOT_CONNECTED" : "INVALID_STATE";
            String detail = "Bridge is not connected".equals(exception.getMessage())
                    ? "YouTube Music bridge is not connected. Open music.youtube.com with the extension loaded."
                    : "Request could not be completed in current state";
            sendError(session, envelope.deviceId(), envelope.requestId(), code, detail);
        } catch (Exception exception) {
            log.error("Failed to process WebSocket message", exception);
            sendError(session, envelope.deviceId(), envelope.requestId(), "INTERNAL_ERROR", "Unable to process message");
        }
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        log.debug("WebSocket connected: {}", session.getId());
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        Set<String> deviceIds = registry.devicesFor(session);
        registry.remove(session);
        for (String deviceId : deviceIds) {
            if (!registry.hasSessions(deviceId)) {
                try {
                    pixelCompanionService.unregister(deviceId, Protocol.VERSION, null);
                } catch (RuntimeException exception) {
                    log.debug("Unable to mark device {} disconnected: {}", deviceId, exception.getMessage());
                }
            }
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.warn("WebSocket transport error: {}", exception.getMessage());
    }

    private <T> T requirePayload(ProtocolEnvelope envelope, Class<T> type, WebSocketSession session) {
        JsonNode payload = envelope.payload();
        if (payload == null || payload.isNull() || payload.isMissingNode()) {
            sendError(session, envelope.deviceId(), envelope.requestId(), "MISSING_PAYLOAD",
                    envelope.type() + " requires a payload");
            return null;
        }
        try {
            return objectMapper.treeToValue(payload, type);
        } catch (Exception exception) {
            sendError(session, envelope.deviceId(), envelope.requestId(), "INVALID_PAYLOAD",
                    "Payload is not valid for " + envelope.type());
            return null;
        }
    }

    private void sendError(WebSocketSession session, String deviceId, String requestId, String code, String message) {
        ErrorPayload payload = new ErrorPayload(code, message, null);
        registry.sendToSession(session, ProtocolEnvelope.of(
                MessageType.ERROR,
                deviceId == null || deviceId.isBlank() ? Protocol.DEVICE_ID : deviceId,
                requestId,
                clock.instant(),
                objectMapper.valueToTree(payload)
        ));
    }
}
