package com.pixelcompanion.controller;

import com.pixelcompanion.device.DeviceNotFoundException;
import com.pixelcompanion.model.ApiError;
import com.pixelcompanion.service.ProtocolViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private final Clock clock;

    public GlobalExceptionHandler(Clock clock) {
        this.clock = clock;
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiError> validation(MethodArgumentNotValidException exception) {
        Map<String, String> fields = new LinkedHashMap<>();
        for (FieldError error : exception.getBindingResult().getFieldErrors()) {
            fields.put(error.getField(), "invalid");
        }
        return response(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Request validation failed", fields);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiError> unreadable(HttpMessageNotReadableException exception) {
        return response(HttpStatus.BAD_REQUEST, "MALFORMED_MESSAGE", "Request body is not valid JSON", null);
    }

    @ExceptionHandler(DeviceNotFoundException.class)
    public ResponseEntity<ApiError> deviceNotFound(DeviceNotFoundException exception) {
        return response(HttpStatus.NOT_FOUND, "DEVICE_NOT_FOUND", "Device is not registered", null);
    }

    @ExceptionHandler({ProtocolViolationException.class, IllegalArgumentException.class})
    public ResponseEntity<ApiError> protocol(RuntimeException exception) {
        return response(HttpStatus.BAD_REQUEST, "PROTOCOL_VIOLATION", "Request could not be processed", null);
    }

    @ExceptionHandler(UnsupportedOperationException.class)
    public ResponseEntity<ApiError> unsupported(UnsupportedOperationException exception) {
        return response(HttpStatus.NOT_IMPLEMENTED, "NOT_IMPLEMENTED", "Requested feature is not available", null);
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<ApiError> illegalState(IllegalStateException exception) {
        String message = exception.getMessage() == null ? "Service unavailable" : exception.getMessage();
        if ("Bridge is not connected".equals(message)) {
            return response(HttpStatus.SERVICE_UNAVAILABLE, "BRIDGE_NOT_CONNECTED",
                    "YouTube Music bridge is not connected. Open music.youtube.com with the extension loaded.", null);
        }
        return response(HttpStatus.CONFLICT, "INVALID_STATE", "Request could not be completed in current state", null);
    }

    @ExceptionHandler(org.springframework.web.servlet.resource.NoResourceFoundException.class)
    public ResponseEntity<ApiError> notFound(org.springframework.web.servlet.resource.NoResourceFoundException exception) {
        return response(HttpStatus.NOT_FOUND, "NOT_FOUND", "Resource not found", null);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiError> unexpected(Exception exception) {
        log.error("Unhandled request error", exception);
        return response(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "Unexpected server error", null);
    }

    private ResponseEntity<ApiError> response(HttpStatus status, String code, String message, Map<String, String> fields) {
        ApiError error = new ApiError(code, message, Instant.now(clock), null, fields);
        return ResponseEntity.status(status).body(error);
    }
}
