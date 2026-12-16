package com.pixelcompanion.model;

public record AckPayload(boolean accepted, String detail) {
}
