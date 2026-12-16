package com.pixelcompanion.device;

import com.pixelcompanion.model.DeviceType;

public final class Esp32Device extends AbstractPixelDevice {

    public Esp32Device(String deviceId) {
        super(deviceId, DeviceType.ESP32);
    }
}
