package com.pixelcompanion.music;

import com.pixelcompanion.model.Action;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.PlaybackState;
import com.pixelcompanion.model.SongMetadata;
import com.pixelcompanion.model.Track;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

@Component
public class SimulatedMusicProvider implements MusicProvider {

    private static final List<Track> TRACKS = List.of(
            new Track("trk-001", "Neon Paper Moon", "The Lo-Fi Lanterns", "Pastel Signals",
                    214, "assets/art-neon.svg"),
            new Track("trk-002", "Tiny Satellite (Midnight Radio Rework with an Extra Long Title)",
                    "Mochi Static", "Pocket Frequencies", 187, "assets/art-satellite.svg"),
            new Track("trk-003", "Marzipan Morning", "Sunday Circuit", "Soft Reset",
                    232, "assets/art-marzipan.svg"),
            new Track("trk-004", "Glasshouse Waltz", "Peach Modem", "Window Light",
                    198, "assets/art-glasshouse.svg"),
            new Track("trk-005", "Cassette Weather", "Low Tide Club", "Analog Postcards",
                    176, "assets/art-cassette.svg"),
            new Track("trk-006", "Blueberry Arcade", "Bit Crush Bouquet", "Eight Bit Garden",
                    245, "assets/art-blueberry.svg"),
            new Track("trk-007", "No Cover Demo", "Local Test", "Missing Artwork",
                    203, "")
    );

    private final Clock clock;

    private int trackIndex;
    private int volume;
    private int positionAtAnchor;
    private PlaybackState playbackState;
    private Instant anchor;

    public SimulatedMusicProvider(Clock clock) {
        this.clock = clock;
        reset();
    }

    @Override
    public synchronized void reset() {
        trackIndex = 0;
        volume = 50;
        positionAtAnchor = 0;
        playbackState = PlaybackState.PAUSED;
        anchor = clock.instant();
    }

    @Override
    public synchronized PlaybackSnapshot snapshot(Instant now) {
        normalize(now);
        return buildSnapshot(now);
    }

    @Override
    public synchronized PlaybackSnapshot apply(Action action, Instant now) {
        normalize(now);
        int currentPosition = positionAtAnchor;

        switch (action) {
            case PLAY -> {
                playbackState = PlaybackState.PLAYING;
                positionAtAnchor = currentPosition;
                anchor = now;
            }
            case PAUSE -> {
                playbackState = PlaybackState.PAUSED;
                positionAtAnchor = currentPosition;
                anchor = now;
            }
            case TOGGLE_PLAY -> {
                if (playbackState == PlaybackState.PLAYING) {
                    playbackState = PlaybackState.PAUSED;
                    positionAtAnchor = currentPosition;
                } else {
                    playbackState = PlaybackState.PLAYING;
                    positionAtAnchor = currentPosition;
                }
                anchor = now;
            }
            case NEXT -> moveTo(trackIndex + 1, now);
            case PREVIOUS -> moveTo(trackIndex - 1, now);
            case VOLUME_UP -> {
                volume = Math.min(100, volume + 10);
                anchor = now;
            }
            case VOLUME_DOWN -> {
                volume = Math.max(0, volume - 10);
                anchor = now;
            }
        }

        return buildSnapshot(now);
    }

    public synchronized List<Track> tracks() {
        return List.copyOf(TRACKS);
    }

    private void normalize(Instant now) {
        long elapsed = Math.max(0, Duration.between(anchor, now).getSeconds());
        if (playbackState != PlaybackState.PLAYING) {
            anchor = now;
            return;
        }

        long position = positionAtAnchor + elapsed;
        while (position >= currentTrack().durationSeconds()) {
            position -= currentTrack().durationSeconds();
            trackIndex = (trackIndex + 1) % TRACKS.size();
        }
        positionAtAnchor = (int) position;
        anchor = now;
    }

    private void moveTo(int index, Instant now) {
        int size = TRACKS.size();
        trackIndex = ((index % size) + size) % size;
        positionAtAnchor = 0;
        anchor = now;
    }

    private PlaybackSnapshot buildSnapshot(Instant now) {
        Track track = currentTrack();
        SongMetadata song = new SongMetadata(
                track.id(),
                track.title(),
                track.artist(),
                track.album(),
                track.durationSeconds(),
                track.artworkUrl(),
                positionAtAnchor
        );
        return new PlaybackSnapshot(song, playbackState, volume, positionAtAnchor, now);
    }

    private Track currentTrack() {
        return TRACKS.get(trackIndex);
    }
}
