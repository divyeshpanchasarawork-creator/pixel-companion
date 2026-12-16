package com.pixelcompanion.model;

import jakarta.validation.constraints.NotNull;

public record CommandPayload(@NotNull Action action) {
}
