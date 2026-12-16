package com.pixelcompanion.model;

public enum MessageType {
    REGISTER,
    REGISTER_ACK,
    COMMAND,
    HEARTBEAT,
    HEARTBEAT_ACK,
    STATE_UPDATE,
    DEVICE_STATE,
    NOW_PLAYING_UPDATE,
    ERROR,
    UNREGISTER,
    RESYNC
}
