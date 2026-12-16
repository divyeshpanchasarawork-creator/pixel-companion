package com.pixelcompanion.device;

import com.pixelcompanion.model.ConnectionState;
import com.pixelcompanion.model.DevicePayload;
import com.pixelcompanion.model.DeviceType;

import java.time.Duration;
import java.time.Instant;

abstract class AbstractPixelDevice implements PixelDevice {

    private final String id;
    private final DeviceType type;
    private ConnectionState state;
    private Instant connectedAt;
    private Instant lastSeenAt;

    protected AbstractPixelDevice(String id, DeviceType type) {
        this.id = id;
        this.type = type;
        this.state = ConnectionState.DISCONNECTED;
    }

    @Override
    public final String id() {
        return id;
    }

    @Override
    public final DeviceType type() {
        return type;
    }

    @Override
    public final synchronized ConnectionState state() {
        return state;
    }

    @Override
    public final synchronized Instant connectedAt() {
        return connectedAt;
    }

    @Override
    public final synchronized Instant lastSeenAt() {
        return lastSeenAt;
    }

    @Override
    public final synchronized DevicePayload payload() {
        return new DevicePayload(state, type, connectedAt, lastSeenAt);
    }

    @Override
    public final synchronized void connect(Instant now) {
        state = ConnectionState.CONNECTED;
        connectedAt = now;
        lastSeenAt = now;
    }

    @Override
    public final synchronized void heartbeat(Instant now) {
        lastSeenAt = now;
        if (state == ConnectionState.DISCONNECTED) {
            connect(now);
        }
    }

    @Override
    public final synchronized void disconnect(Instant now) {
        state = ConnectionState.DISCONNECTED;
        lastSeenAt = now;
    }

    @Override
    public final synchronized boolean isStale(Instant now, Duration timeout) {
        return state == ConnectionState.CONNECTED
                && lastSeenAt != null
                && !now.isBefore(lastSeenAt.plus(timeout));
    }
}
