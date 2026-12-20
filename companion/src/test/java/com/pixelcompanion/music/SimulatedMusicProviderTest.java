package com.pixelcompanion.music;

import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.PlaybackState;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SimulatedMusicProviderTest {

    private static final Instant START = Instant.parse("2026-01-01T00:00:00Z");

    private SimulatedMusicProvider provider;

    @BeforeEach
    void setUp() {
        provider = new SimulatedMusicProvider(Clock.fixed(START, ZoneOffset.UTC));
        provider.reset();
    }

    @Test
    void startsPausedWithFirstTrack() {
        PlaybackSnapshot snapshot = provider.snapshot(START);

        assertEquals("trk-001", snapshot.song().id());
        assertEquals(PlaybackState.PAUSED, snapshot.playbackState());
        assertEquals(50, snapshot.volume());
        assertEquals(0, snapshot.positionSeconds());
    }

    @Test
    void nextAndPreviousChangeTracks() {
        PlaybackSnapshot next = provider.apply(Action.NEXT, START);
        assertEquals("trk-002", next.song().id());
        assertEquals(0, next.positionSeconds());

        PlaybackSnapshot previous = provider.apply(Action.PREVIOUS, START);
        assertEquals("trk-001", previous.song().id());
    }

    @Test
    void previousWrapsToLastTrack() {
        PlaybackSnapshot snapshot = provider.apply(Action.PREVIOUS, START);
        assertEquals("trk-007", snapshot.song().id());
    }

    @Test
    void playAdvancesPositionAndPauseHoldsIt() {
        provider.apply(Action.PLAY, START);
        PlaybackSnapshot playing = provider.snapshot(START.plusSeconds(10));
        assertEquals(PlaybackState.PLAYING, playing.playbackState());
        assertEquals(10, playing.positionSeconds());

        provider.apply(Action.PAUSE, START.plusSeconds(10));
        PlaybackSnapshot paused = provider.snapshot(START.plusSeconds(40));
        assertEquals(PlaybackState.PAUSED, paused.playbackState());
        assertEquals(10, paused.positionSeconds());
    }

    @Test
    void togglePlaySwitchesState() {
        assertEquals(PlaybackState.PLAYING, provider.apply(Action.TOGGLE_PLAY, START).playbackState());
        assertEquals(PlaybackState.PAUSED, provider.apply(Action.TOGGLE_PLAY, START).playbackState());
    }

    @Test
    void volumeChangesRespectBounds() {
        assertEquals(60, provider.apply(Action.VOLUME_UP, START).volume());
        for (int i = 0; i < 10; i += 1) {
            provider.apply(Action.VOLUME_UP, START);
        }
        assertEquals(100, provider.snapshot(START).volume());

        for (int i = 0; i < 20; i += 1) {
            provider.apply(Action.VOLUME_DOWN, START);
        }
        assertEquals(0, provider.snapshot(START).volume());
    }

    @Test
    void autoAdvancesWhenTrackDurationIsExceeded() {
        provider.apply(Action.PLAY, START);
        PlaybackSnapshot snapshot = provider.snapshot(START.plusSeconds(215));

        assertEquals("trk-002", snapshot.song().id());
        assertEquals(1, snapshot.positionSeconds());
        assertTrue(snapshot.song().durationSeconds() > snapshot.positionSeconds());
    }

    @Test
    void sampleTracksUseOriginalMetadataAndLocalArtwork() {
        assertEquals(7, provider.tracks().size());
        assertTrue(provider.tracks().subList(0, 6).stream().allMatch(track -> track.artworkUrl().startsWith("assets/")));
        assertEquals("", provider.tracks().get(6).artworkUrl());
        assertEquals("No Cover Demo", provider.tracks().get(6).title());
    }
}
