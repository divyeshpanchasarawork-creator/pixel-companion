package com.pixelcompanion.controller;

import com.pixelcompanion.model.CommandRequest;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.service.PixelCompanionService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class CommandController {

    private final PixelCompanionService pixelCompanionService;

    public CommandController(PixelCompanionService pixelCompanionService) {
        this.pixelCompanionService = pixelCompanionService;
    }

    @PostMapping("/commands")
    public PlaybackSnapshot command(@Valid @RequestBody CommandRequest request) {
        return pixelCompanionService.handleCommand(request);
    }
}
