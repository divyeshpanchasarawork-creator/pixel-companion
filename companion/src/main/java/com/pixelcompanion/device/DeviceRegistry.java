package com.pixelcompanion.device;

import com.pixelcompanion.model.DevicePayload;
import com.pixelcompanion.model.DeviceType;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

@Component
public class DeviceRegistry {

    private final ConcurrentMap<String, PixelDevice> devices = new ConcurrentHashMap<>();

    public PixelDevice register(String deviceId, DeviceType type, Instant now) {
        PixelDevice device = switch (type) {
            case SIMULATED -> new SimulatedDevice(deviceId);
            case ESP32 -> new Esp32Device(deviceId);
        };
        device.connect(now);
        devices.put(deviceId, device);
        return device;
    }

    public Optional<PixelDevice> find(String deviceId) {
        return Optional.ofNullable(devices.get(deviceId));
    }

    public PixelDevice require(String deviceId) {
        return find(deviceId).orElseThrow(() -> new DeviceNotFoundException(deviceId));
    }

    public void heartbeat(String deviceId, Instant now) {
        require(deviceId).heartbeat(now);
    }

    public void disconnect(String deviceId, Instant now) {
        require(deviceId).disconnect(now);
    }

    public DevicePayload payload(String deviceId) {
        return require(deviceId).payload();
    }

    public List<DevicePayload> payloads() {
        return devices.values().stream()
                .map(PixelDevice::payload)
                .sorted(Comparator.comparing(DevicePayload::state).reversed()
                        .thenComparing(DevicePayload::lastSeenAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
    }

    public int connectedCount() {
        return connectedDeviceIds().size();
    }

    public List<String> connectedDeviceIds() {
        return devices.values().stream()
                .filter(device -> device.state() == com.pixelcompanion.model.ConnectionState.CONNECTED)
                .map(PixelDevice::id)
                .toList();
    }

    public List<String> pruneStale(Instant now, Duration timeout) {
        return devices.values().stream()
                .filter(device -> device.isStale(now, timeout))
                .peek(device -> device.disconnect(now))
                .map(PixelDevice::id)
                .toList();
    }

    public void clear() {
        devices.clear();
    }
}
