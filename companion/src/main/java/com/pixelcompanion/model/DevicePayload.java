package com.pixelcompanion.model;

import java.time.Instant;

public record DevicePayload(
        ConnectionState state,
        DeviceType clientType,
        Instant connectedAt,
        Instant lastSeenAt
) {
}
