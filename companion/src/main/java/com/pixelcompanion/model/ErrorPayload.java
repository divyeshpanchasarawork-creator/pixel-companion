package com.pixelcompanion.model;

import jakarta.validation.constraints.NotBlank;

public record ErrorPayload(@NotBlank String code, @NotBlank String message, String details) {
}
