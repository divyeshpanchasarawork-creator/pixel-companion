package com.pixelcompanion.controller;

import com.pixelcompanion.model.Protocol;
import com.pixelcompanion.model.StatusResponse;
import com.pixelcompanion.service.PixelCompanionService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class StatusController {

    private final PixelCompanionService pixelCompanionService;

    public StatusController(PixelCompanionService pixelCompanionService) {
        this.pixelCompanionService = pixelCompanionService;
    }

    @GetMapping("/status")
    public StatusResponse status(@RequestParam(defaultValue = Protocol.DEVICE_ID) String deviceId) {
        return pixelCompanionService.status(deviceId);
    }
}
