package com.pixelcompanion.music;

import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.PlaybackSnapshot;
import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
public class YouTubeMusicProvider implements MusicProvider {

    @Override
    public PlaybackSnapshot snapshot(Instant now) {
        throw new UnsupportedOperationException("YouTube Music integration is planned for Phase 4 and is not implemented.");
    }

    @Override
    public PlaybackSnapshot apply(Action action, Instant now) {
        throw new UnsupportedOperationException("YouTube Music integration is planned for Phase 4 and is not implemented.");
    }

    @Override
    public void reset() {
        throw new UnsupportedOperationException("YouTube Music integration is planned for Phase 4 and is not implemented.");
    }
}
