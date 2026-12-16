package com.pixelcompanion.device;

public class DeviceNotFoundException extends RuntimeException {

    public DeviceNotFoundException(String deviceId) {
        super("Device is not registered: " + deviceId);
    }
}
