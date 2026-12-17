package com.pixelcompanion.config;

import com.pixelcompanion.websocket.BridgeWebSocketHandler;
import com.pixelcompanion.websocket.PixelCompanionWebSocketHandler;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.socket.server.standard.ServletServerContainerFactoryBean;

import java.util.Map;
import java.util.Set;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private static final Set<String> ALLOWED_ORIGINS = Set.of(
            "http://localhost",
            "http://127.0.0.1",
            "https://localhost",
            "https://127.0.0.1",
            "https://music.youtube.com"
    );

    private final PixelCompanionWebSocketHandler handler;
    private final BridgeWebSocketHandler bridgeWebSocketHandler;

    public WebSocketConfig(PixelCompanionWebSocketHandler handler, BridgeWebSocketHandler bridgeWebSocketHandler) {
        this.handler = handler;
        this.bridgeWebSocketHandler = bridgeWebSocketHandler;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        HandshakeInterceptor originInterceptor = new HandshakeInterceptor() {
            @Override
            public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                           WebSocketHandler wsHandler, Map<String, Object> attributes) {
                String origin = request.getHeaders().getFirst("Origin");
                if (origin == null || origin.isBlank()) {
                    return true; // non-browser clients (ESP32/tools/tests)
                }
                String normalized = origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin;
                if (ALLOWED_ORIGINS.contains(normalized)) {
                    return true;
                }
                if (normalized.startsWith("chrome-extension://")) {
                    return true; // Pixel Companion Bridge extension (MV3 background service worker)
                }
                return normalized.startsWith("http://localhost:")
                        || normalized.startsWith("http://127.0.0.1:")
                        || normalized.startsWith("https://localhost:")
                        || normalized.startsWith("https://127.0.0.1:");
            }

            @Override
            public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                       WebSocketHandler wsHandler, Exception exception) {
            }
        };
        // setAllowedOriginPatterns("*") delegates browser-origin enforcement to the interceptor above,
        // which allows localhost/music.youtube.com and rejects other browser origins; missing Origin is allowed.
        registry.addHandler(handler, "/ws/pixelpod")
                .addInterceptors(originInterceptor)
                .setAllowedOriginPatterns("*");
        registry.addHandler(bridgeWebSocketHandler, "/ws/bridge/youtube-music")
                .addInterceptors(originInterceptor)
                .setAllowedOriginPatterns("*");
    }

    @Bean
    public ServletServerContainerFactoryBean createWebSocketContainer() {
        ServletServerContainerFactoryBean container = new ServletServerContainerFactoryBean();
        container.setMaxTextMessageBufferSize(64 * 1024);
        container.setMaxBinaryMessageBufferSize(16 * 1024);
        container.setMaxSessionIdleTimeout(60_000L);
        return container;
    }
}
