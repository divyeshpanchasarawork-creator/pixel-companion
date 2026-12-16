package com.pixelcompanion.controller;

import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.service.PixelCompanionService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class NowPlayingController {

    private final PixelCompanionService pixelCompanionService;

    public NowPlayingController(PixelCompanionService pixelCompanionService) {
        this.pixelCompanionService = pixelCompanionService;
    }

    @GetMapping("/now-playing")
    public PlaybackSnapshot nowPlaying() {
        return pixelCompanionService.nowPlaying();
    }
}
