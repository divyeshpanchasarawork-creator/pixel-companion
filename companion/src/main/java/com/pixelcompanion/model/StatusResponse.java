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
        List<DevicePayload> devices,
        ControlledTabPayload controlledTab,
        CommandAckPayload lastCommandAck
) {
    public static StatusResponse of(Instant serverTime, String provider, boolean bridgeConnected, String deviceId,
                                    DevicePayload device, PlaybackSnapshot playback, List<DevicePayload> devices,
                                    ControlledTabPayload controlledTab, CommandAckPayload lastCommandAck) {
        return new StatusResponse(Protocol.VERSION, serverTime, provider, bridgeConnected, deviceId, device, playback, devices.size(), devices, controlledTab, lastCommandAck);
    }
}
