package com.pixelcompanion.music;

import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.PlaybackSnapshot;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
@Primary
public class MusicProviderRouter implements MusicProvider {

    private final SimulatedMusicProvider simulatedMusicProvider;
    private final BridgeMusicProvider bridgeMusicProvider;
    private final String provider;

    public MusicProviderRouter(
            SimulatedMusicProvider simulatedMusicProvider,
            BridgeMusicProvider bridgeMusicProvider,
            @Value("${pixelcompanion.provider:${pixelcompanion.music.provider:simulated}}") String provider
    ) {
        this.simulatedMusicProvider = simulatedMusicProvider;
        this.bridgeMusicProvider = bridgeMusicProvider;
        this.provider = provider;
    }

    @Override
    public PlaybackSnapshot snapshot(Instant now) {
        return active().snapshot(now);
    }

    @Override
    public PlaybackSnapshot apply(Action action, Instant now) {
        return active().apply(action, now);
    }

    @Override
    public void reset() {
        active().reset();
    }

    public MusicProvider active() {
        return isBridgeProvider() ? bridgeMusicProvider : simulatedMusicProvider;
    }

    public String providerName() {
        return isBridgeProvider() ? "youtube-music-bridge" : "simulated";
    }

    public boolean bridgeConnected() {
        return isBridgeProvider() && bridgeMusicProvider.isBridgeConnected();
    }

    public com.pixelcompanion.model.ControlledTabPayload controlledTab() {
        return isBridgeProvider() ? bridgeMusicProvider.controlledTab() : null;
    }

    public com.pixelcompanion.model.CommandAckPayload lastAck() {
        return isBridgeProvider() ? bridgeMusicProvider.lastAck() : null;
    }

    public void expirePendingCommandAcks() {
        if (isBridgeProvider()) {
            bridgeMusicProvider.expirePendingCommands();
        }
    }

    private boolean isBridgeProvider() {
        return "youtube-music-bridge".equalsIgnoreCase(provider)
                || "youtube".equalsIgnoreCase(provider)
                || "ytmusic".equalsIgnoreCase(provider)
                || "youtube-music".equalsIgnoreCase(provider)
                || "bridge".equalsIgnoreCase(provider);
    }
}
