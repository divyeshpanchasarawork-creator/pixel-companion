package com.pixelcompanion.model;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.time.Instant;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record ProtocolEnvelope(
        @NotNull @Min(1) Integer protocolVersion,
        @NotNull MessageType type,
        @NotBlank String deviceId,
        String requestId,
        Instant timestamp,
        JsonNode payload
) {
    public static ProtocolEnvelope of(MessageType type, String deviceId, String requestId, Instant timestamp, JsonNode payload) {
        return new ProtocolEnvelope(Protocol.VERSION, type, deviceId, requestId, timestamp, payload);
    }

    public static JsonNode emptyPayload() {
        return JsonNodeFactory.instance.objectNode();
    }
}
