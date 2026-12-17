package com.pixelcompanion.model;

import java.time.Instant;

public record CommandAckPayload(
        String action,
        boolean ok,
        String error,
        Instant at
) {
}
