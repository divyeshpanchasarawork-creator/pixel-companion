package com.pixelcompanion.service;

import com.pixelcompanion.device.DeviceRegistry;
import com.pixelcompanion.model.AckPayload;
import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.CommandRequest;
import com.pixelcompanion.model.ConnectionState;
import com.pixelcompanion.model.DevicePayload;
import com.pixelcompanion.model.DeviceType;
import com.pixelcompanion.model.ErrorPayload;
import com.pixelcompanion.model.MessageType;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.Protocol;
import com.pixelcompanion.model.RegisterPayload;
import com.pixelcompanion.model.StatusResponse;
import com.pixelcompanion.music.MusicProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

@Service
public class PixelCompanionService {

    private final MusicProvider musicProvider;
    private final DeviceRegistry deviceRegistry;
    private final StatePublisher statePublisher;
    private final Clock clock;
    private final Duration heartbeatTimeout;

    public PixelCompanionService(
            MusicProvider musicProvider,
            DeviceRegistry deviceRegistry,
            StatePublisher statePublisher,
            Clock clock,
            @Value("${pixelcompanion.heartbeat-timeout:PT15S}") Duration heartbeatTimeout
    ) {
        this.musicProvider = musicProvider;
        this.deviceRegistry = deviceRegistry;
        this.statePublisher = statePublisher;
        this.clock = clock;
        this.heartbeatTimeout = heartbeatTimeout;
    }

    public PlaybackSnapshot handleCommand(CommandRequest command) {
        validateVersion(command.protocolVersion(), command.requestId());
        validateDeviceId(command.deviceId());
        requireRegistered(command.deviceId());

        PlaybackSnapshot snapshot = musicProvider.apply(command.action(), clock.instant());
        if (!bridgeConnected()) {
            statePublisher.publishState(command.deviceId(), snapshot);
            statePublisher.publishNowPlaying(command.deviceId(), snapshot);
        }
        return snapshot;
    }

    public void register(String deviceId, Integer version, RegisterPayload payload, String requestId) {
        validateVersion(version, requestId);
        validateDeviceId(deviceId);
        if (payload == null || payload.clientType() == null || payload.clientType().isBlank()) {
            throw new ProtocolViolationException("REGISTER payload must include clientType");
        }

        DeviceType type;
        try {
            type = DeviceType.valueOf(payload.clientType().toUpperCase());
        } catch (IllegalArgumentException exception) {
            throw new ProtocolViolationException("Unknown clientType: " + payload.clientType());
        }

        Instant now = clock.instant();
        deviceRegistry.register(deviceId, type, now);
        statePublisher.publish(deviceId, MessageType.REGISTER_ACK, requestId, now,
                new AckPayload(true, "registered as " + type));
        publishDeviceState(deviceId, now);
        publishState(deviceId, musicProvider.snapshot(now), now);
    }

    public void heartbeat(String deviceId, Integer version, String requestId) {
        validateVersion(version, requestId);
        validateDeviceId(deviceId);
        Instant now = clock.instant();
        deviceRegistry.heartbeat(deviceId, now);
        statePublisher.publish(deviceId, MessageType.HEARTBEAT_ACK, requestId, now,
                new AckPayload(true, "alive"));
    }

    public void unregister(String deviceId, Integer version, String requestId) {
        validateVersion(version, requestId);
        validateDeviceId(deviceId);
        Instant now = clock.instant();
        deviceRegistry.find(deviceId).ifPresent(device -> device.disconnect(now));
        publishDeviceState(deviceId, now);
        statePublisher.publish(deviceId, MessageType.REGISTER_ACK, requestId, now,
                new AckPayload(true, "unregistered"));
    }

    public void resync(String deviceId, Integer version, String requestId) {
        validateVersion(version, requestId);
        validateDeviceId(deviceId);
        DevicePayload payload = deviceRegistry.payload(deviceId);
        Instant now = clock.instant();
        statePublisher.publish(deviceId, MessageType.DEVICE_STATE, requestId, now, payload);
        statePublisher.publishState(deviceId, musicProvider.snapshot(now), now);
    }

    public void publishStateForDevice(String deviceId) {
        Instant now = clock.instant();
        PlaybackSnapshot snapshot = musicProvider.snapshot(now);
        statePublisher.publish(deviceId, MessageType.STATE_UPDATE, null, now, snapshot);
        statePublisher.publish(deviceId, MessageType.NOW_PLAYING_UPDATE, null, now, snapshot);
    }

    public StatusResponse status(String deviceId) {
        Instant now = clock.instant();
        DevicePayload device = deviceRegistry.find(deviceId).isPresent()
                ? deviceRegistry.payload(deviceId)
                : new DevicePayload(ConnectionState.DISCONNECTED, null, null, null);
        return StatusResponse.of(now, musicProviderName(), bridgeConnected(), deviceId, device, musicProvider.snapshot(now), deviceRegistry.payloads(), controlledTab(), lastCommandAck());
    }

    public com.pixelcompanion.model.ControlledTabPayload controlledTab() {
        if (musicProvider instanceof com.pixelcompanion.music.MusicProviderRouter router) {
            return router.controlledTab();
        }
        return null;
    }

    public com.pixelcompanion.model.CommandAckPayload lastCommandAck() {
        if (musicProvider instanceof com.pixelcompanion.music.MusicProviderRouter router) {
            return router.lastAck();
        }
        return null;
    }

    public PlaybackSnapshot nowPlaying() {
        return musicProvider.snapshot(clock.instant());
    }

    public void tick() {
        Instant now = clock.instant();
        if (musicProvider instanceof com.pixelcompanion.music.MusicProviderRouter router) {
            router.expirePendingCommandAcks();
        }
        PlaybackSnapshot snapshot = musicProvider.snapshot(now);
        // In bridge mode, state is driven by bridge STATE events. Avoid overwriting UI with stale/empty snapshots.
        if (!bridgeConnected()) {
            for (String deviceId : deviceRegistry.connectedDeviceIds()) {
                statePublisher.publishState(deviceId, snapshot, now);
            }
        }
    }

    public void pruneStaleDevices() {
        Instant now = clock.instant();
        for (String deviceId : deviceRegistry.pruneStale(now, heartbeatTimeout)) {
            publishDeviceState(deviceId, now);
        }
    }

    public Duration heartbeatTimeout() {
        return heartbeatTimeout;
    }

    public String musicProviderName() {
        if (musicProvider instanceof com.pixelcompanion.music.MusicProviderRouter router) {
            return router.providerName();
        }
        return "unknown";
    }

    public boolean bridgeConnected() {
        if (musicProvider instanceof com.pixelcompanion.music.MusicProviderRouter router) {
            return router.bridgeConnected();
        }
        return false;
    }

    public List<String> connectedDeviceIds() {
        return deviceRegistry.connectedDeviceIds();
    }

    private void publishDeviceState(String deviceId, Instant now) {
        deviceRegistry.find(deviceId)
                .ifPresent(device -> statePublisher.publish(deviceId, MessageType.DEVICE_STATE, null, now, device.payload()));
    }

    private void publishState(String deviceId, PlaybackSnapshot snapshot, Instant now) {
        PlaybackSnapshot timestamped = new PlaybackSnapshot(
                snapshot.song(),
                snapshot.playbackState(),
                snapshot.volume(),
                snapshot.positionSeconds(),
                now
        );
        statePublisher.publish(deviceId, MessageType.STATE_UPDATE, null, now, timestamped);
        statePublisher.publish(deviceId, MessageType.NOW_PLAYING_UPDATE, null, now, timestamped);
    }

    private void requireRegistered(String deviceId) {
        deviceRegistry.require(deviceId);
    }

    private void validateVersion(Integer version, String requestId) {
        if (version == null || version != Protocol.VERSION) {
            throw new ProtocolViolationException("Unsupported protocolVersion: " + version);
        }
    }

    private void validateDeviceId(String deviceId) {
        if (deviceId == null || deviceId.isBlank()) {
            throw new ProtocolViolationException("deviceId must not be blank");
        }
    }

    public ErrorPayload error(String code, String message, String details) {
        return new ErrorPayload(code, message, details);
    }
}
