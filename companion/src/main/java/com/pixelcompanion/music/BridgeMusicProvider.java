package com.pixelcompanion.music;

import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.PlaybackState;
import com.pixelcompanion.model.SongMetadata;
import com.pixelcompanion.service.BridgeSessionRegistry;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;

@Component
public class BridgeMusicProvider implements MusicProvider {

    private final Clock clock;
    private final BridgeSessionRegistry bridgeSessionRegistry;
    private final AtomicReference<PlaybackSnapshot> lastSnapshot = new AtomicReference<>();
    private final java.util.concurrent.atomic.AtomicLong lastStateSeq = new java.util.concurrent.atomic.AtomicLong(-1);

    public BridgeMusicProvider(Clock clock, BridgeSessionRegistry bridgeSessionRegistry) {
        this.clock = clock;
        this.bridgeSessionRegistry = bridgeSessionRegistry;
        this.lastSnapshot.set(empty(clock.instant()));
    }

    @Override
    public synchronized PlaybackSnapshot snapshot(Instant now) {
        PlaybackSnapshot current = lastSnapshot.get();
        if (current == null) {
            current = empty(now);
            lastSnapshot.set(current);
        }
        return new PlaybackSnapshot(current.song(), current.playbackState(), current.volume(), current.positionSeconds(), now);
    }

    @Override
    public synchronized PlaybackSnapshot apply(Action action, Instant now) {
        if (!bridgeSessionRegistry.hasActiveSession()) {
            throw new IllegalStateException("Bridge is not connected");
        }
        bridgeSessionRegistry.sendCommand(action, "cmd-" + java.util.UUID.randomUUID());
        PlaybackSnapshot current = lastSnapshot.get();
        return current != null ? new PlaybackSnapshot(current.song(), current.playbackState(), current.volume(), current.positionSeconds(), now) : empty(now);
    }

    @Override
    public synchronized void reset() {
        lastSnapshot.set(empty(clock.instant()));
    }

    public synchronized void updateFromBridge(PlaybackSnapshot snapshot, long stateSeq) {
        if (snapshot == null || snapshot.song() == null) {
            return;
        }
        long last = lastStateSeq.get();
        if (stateSeq > 0) {
            if (last > 0 && stateSeq <= last && stateSeq != 1) {
                return;
            }
            lastStateSeq.set(stateSeq);
        }
        lastSnapshot.set(snapshot);
    }

    public boolean isBridgeConnected() {
        return bridgeSessionRegistry.hasActiveSession();
    }

    public com.pixelcompanion.model.ControlledTabPayload controlledTab() {
        return bridgeSessionRegistry.controlledTab();
    }

    public com.pixelcompanion.model.CommandAckPayload lastAck() {
        return bridgeSessionRegistry.lastAck();
    }

    public void expirePendingCommands() {
        bridgeSessionRegistry.expirePendingCommands();
    }

    private PlaybackSnapshot empty(Instant now) {
        SongMetadata song = new SongMetadata("bridge-waiting", "Waiting for YouTube Music", "Open music.youtube.com",
                "Pixel Companion Bridge", 0, "", 0);
        return new PlaybackSnapshot(song, PlaybackState.PAUSED, 50, 0, now);
    }
}
