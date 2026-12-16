package com.pixelcompanion.model;

public record Track(
        String id,
        String title,
        String artist,
        String album,
        int durationSeconds,
        String artworkUrl
) {
}
