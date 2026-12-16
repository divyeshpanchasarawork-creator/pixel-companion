package com.pixelcompanion.device;

import com.pixelcompanion.model.ConnectionState;
import com.pixelcompanion.model.DevicePayload;
import com.pixelcompanion.model.DeviceType;

import java.time.Duration;
import java.time.Instant;

public interface PixelDevice {
    String id();

    DeviceType type();

    ConnectionState state();

    Instant connectedAt();

    Instant lastSeenAt();

    DevicePayload payload();

    void connect(Instant now);

    void heartbeat(Instant now);

    void disconnect(Instant now);

    boolean isStale(Instant now, Duration timeout);
}
