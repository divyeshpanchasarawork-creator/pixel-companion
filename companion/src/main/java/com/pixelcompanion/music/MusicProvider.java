package com.pixelcompanion.music;

import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.PlaybackSnapshot;

import java.time.Instant;

public interface MusicProvider {
    PlaybackSnapshot snapshot(Instant now);

    PlaybackSnapshot apply(Action action, Instant now);

    void reset();
}
