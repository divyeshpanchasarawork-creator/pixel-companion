package com.pixelcompanion.model;

import java.time.Instant;

public record PlaybackSnapshot(
        SongMetadata song,
        PlaybackState playbackState,
        int volume,
        int positionSeconds,
        Instant updatedAt
) {
    public PlaybackSnapshot withPosition(int nextPosition) {
        return new PlaybackSnapshot(song, playbackState, volume, nextPosition, updatedAt);
    }
}
