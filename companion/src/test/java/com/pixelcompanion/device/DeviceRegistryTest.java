package com.pixelcompanion.device;

import com.pixelcompanion.model.ConnectionState;
import com.pixelcompanion.model.DeviceType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DeviceRegistryTest {

    private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");

    private DeviceRegistry registry;

    @BeforeEach
    void setUp() {
        registry = new DeviceRegistry();
        registry.clear();
    }

    @Test
    void createsCorrectDeviceImplementationForEachClientType() {
        PixelDevice simulated = registry.register("sim-1", DeviceType.SIMULATED, NOW);
        PixelDevice esp32 = registry.register("esp-1", DeviceType.ESP32, NOW);

        assertTrue(simulated instanceof SimulatedDevice);
        assertTrue(esp32 instanceof Esp32Device);
        assertEquals(ConnectionState.CONNECTED, simulated.state());
        assertEquals(ConnectionState.CONNECTED, esp32.state());
        assertEquals(2, registry.connectedCount());
    }

    @Test
    void heartbeatUpdatesLastSeen() {
        registry.register("sim-1", DeviceType.SIMULATED, NOW);
        registry.heartbeat("sim-1", NOW.plusSeconds(5));

        assertEquals(NOW.plusSeconds(5), registry.payload("sim-1").lastSeenAt());
    }

    @Test
    void pruneStaleMarksDeviceDisconnected() {
        registry.register("sim-1", DeviceType.SIMULATED, NOW);

        assertEquals(java.util.List.of(), registry.pruneStale(NOW.plusSeconds(14), Duration.ofSeconds(15)));
        assertEquals(java.util.List.of("sim-1"), registry.pruneStale(NOW.plusSeconds(15), Duration.ofSeconds(15)));
        assertEquals(ConnectionState.DISCONNECTED, registry.payload("sim-1").state());
    }

    @Test
    void disconnectAndRequireBehavePredictably() {
        registry.register("sim-1", DeviceType.SIMULATED, NOW);
        registry.disconnect("sim-1", NOW.plusSeconds(1));

        assertEquals(ConnectionState.DISCONNECTED, registry.payload("sim-1").state());
        assertEquals(0, registry.connectedCount());
        assertThrows(DeviceNotFoundException.class, () -> registry.require("missing"));
    }
}
