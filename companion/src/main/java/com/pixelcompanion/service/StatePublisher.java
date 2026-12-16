package com.pixelcompanion.service;

import com.pixelcompanion.model.DevicePayload;
import com.pixelcompanion.model.ErrorPayload;
import com.pixelcompanion.model.MessageType;
import com.pixelcompanion.model.PlaybackSnapshot;

import java.time.Instant;

public interface StatePublisher {
    void publish(String deviceId, MessageType type, String requestId, Instant timestamp, Object payload);

    default void publishState(String deviceId, PlaybackSnapshot snapshot) {
        publish(deviceId, MessageType.STATE_UPDATE, null, snapshot.updatedAt(), snapshot);
    }

    default void publishState(String deviceId, PlaybackSnapshot snapshot, Instant timestamp) {
        publish(deviceId, MessageType.STATE_UPDATE, null, timestamp, snapshot);
    }

    default void publishNowPlaying(String deviceId, PlaybackSnapshot snapshot) {
        publish(deviceId, MessageType.NOW_PLAYING_UPDATE, null, snapshot.updatedAt(), snapshot);
    }

    default void publishDeviceState(String deviceId, DevicePayload payload) {
        publish(deviceId, MessageType.DEVICE_STATE, null, Instant.now(), payload);
    }

    default void publishError(String deviceId, ErrorPayload payload, String requestId) {
        publish(deviceId, MessageType.ERROR, requestId, Instant.now(), payload);
    }
}
