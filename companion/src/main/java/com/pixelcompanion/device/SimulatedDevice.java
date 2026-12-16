package com.pixelcompanion.device;

import com.pixelcompanion.model.DeviceType;

public final class SimulatedDevice extends AbstractPixelDevice {

    public SimulatedDevice(String deviceId) {
        super(deviceId, DeviceType.SIMULATED);
    }
}
