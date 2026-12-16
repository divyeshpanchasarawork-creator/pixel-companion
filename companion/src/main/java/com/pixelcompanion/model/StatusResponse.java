package com.pixelcompanion.model;

import java.time.Instant;
import java.util.List;

public record StatusResponse(
        int protocolVersion,
        Instant serverTime,
        String provider,
        boolean bridgeConnected,
        String deviceId,
        DevicePayload device,
        PlaybackSnapshot playback,
        int connectedDevices,
        List<DevicePayload> devices
) {
    public static StatusResponse of(Instant serverTime, String provider, boolean bridgeConnected, String deviceId,
                                    DevicePayload device, PlaybackSnapshot playback, List<DevicePayload> devices) {
        return new StatusResponse(Protocol.VERSION, serverTime, provider, bridgeConnected, deviceId, device, playback, devices.size(), devices);
    }
}
