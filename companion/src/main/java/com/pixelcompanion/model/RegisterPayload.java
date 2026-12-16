package com.pixelcompanion.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record RegisterPayload(
        @NotBlank @Pattern(regexp = "SIMULATED|ESP32") String clientType,
        @Size(max = 64) String model,
        @Size(max = 64) String firmwareVersion
) {
}
