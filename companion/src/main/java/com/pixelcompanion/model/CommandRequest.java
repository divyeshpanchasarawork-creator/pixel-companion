package com.pixelcompanion.model;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record CommandRequest(
        @NotNull @Min(1) @Max(1) Integer protocolVersion,
        @NotBlank @Size(max = 64) @Pattern(regexp = "^[a-zA-Z0-9._:-]+$") String deviceId,
        @NotNull Action action,
        @Size(max = 64) @Pattern(regexp = "^[a-zA-Z0-9._:-]*$") String requestId
) {
}
