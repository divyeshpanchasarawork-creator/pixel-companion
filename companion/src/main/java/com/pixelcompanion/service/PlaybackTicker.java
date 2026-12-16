package com.pixelcompanion.service;

import org.springframework.stereotype.Component;

@Component
public class PlaybackTicker {

    private final PixelCompanionService pixelCompanionService;

    public PlaybackTicker(PixelCompanionService pixelCompanionService) {
        this.pixelCompanionService = pixelCompanionService;
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedRate = 1000)
    public void tick() {
        pixelCompanionService.tick();
        pixelCompanionService.pruneStaleDevices();
    }
}
