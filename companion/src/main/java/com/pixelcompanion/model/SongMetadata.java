package com.pixelcompanion.model;

public record SongMetadata(
        String id,
        String title,
        String artist,
        String album,
        int durationSeconds,
        String artworkUrl,
        int positionSeconds
) {
}
