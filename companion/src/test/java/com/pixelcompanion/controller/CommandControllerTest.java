package com.pixelcompanion.controller;

import com.pixelcompanion.device.DeviceNotFoundException;
import com.pixelcompanion.model.PlaybackSnapshot;
import com.pixelcompanion.model.PlaybackState;
import com.pixelcompanion.model.SongMetadata;
import com.pixelcompanion.service.PixelCompanionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CommandControllerTest {

    private PixelCompanionService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        service = Mockito.mock(PixelCompanionService.class);
        Clock clock = Clock.fixed(Instant.parse("2026-01-01T00:00:00Z"), ZoneOffset.UTC);
        mockMvc = MockMvcBuilders.standaloneSetup(new CommandController(service))
                .setControllerAdvice(new GlobalExceptionHandler(clock))
                .build();
    }

    @Test
    void validCommandReturnsPlaybackSnapshot() throws Exception {
        SongMetadata song = new SongMetadata("trk-001", "Neon Paper Moon", "The Lo-Fi Lanterns",
                "Pastel Signals", 214, "assets/art-neon.svg", 0);
        PlaybackSnapshot snapshot = new PlaybackSnapshot(song, PlaybackState.PLAYING, 50, 0,
                Instant.parse("2026-01-01T00:00:00Z"));
        when(service.handleCommand(any())).thenReturn(snapshot);

        mockMvc.perform(post("/api/v1/commands")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"protocolVersion\":1,\"deviceId\":\"pixelcompanion-01\",\"action\":\"NEXT\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.song.title").value("Neon Paper Moon"))
                .andExpect(jsonPath("$.playbackState").value("PLAYING"));
    }

    @Test
    void invalidCommandReturnsValidationError() throws Exception {
        mockMvc.perform(post("/api/v1/commands")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"protocolVersion\":1,\"deviceId\":\"pixelcompanion-01\",\"action\":null}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.fieldErrors.action").exists());
    }

    @Test
    void unsupportedProtocolVersionReturnsProtocolError() throws Exception {
        when(service.handleCommand(any())).thenThrow(new IllegalArgumentException("Unsupported protocolVersion: 9"));

        mockMvc.perform(post("/api/v1/commands")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"protocolVersion\":9,\"deviceId\":\"pixelcompanion-01\",\"action\":\"NEXT\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.fieldErrors.protocolVersion").exists());
    }

    @Test
    void unregisteredDeviceReturnsNotFound() throws Exception {
        when(service.handleCommand(any())).thenThrow(new DeviceNotFoundException("pixelcompanion-01"));

        mockMvc.perform(post("/api/v1/commands")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"protocolVersion\":1,\"deviceId\":\"pixelcompanion-01\",\"action\":\"NEXT\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("DEVICE_NOT_FOUND"));
    }
}
