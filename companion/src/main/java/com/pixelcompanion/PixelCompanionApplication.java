package com.pixelcompanion;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class PixelCompanionApplication {

    public static void main(String[] args) {
        SpringApplication.run(PixelCompanionApplication.class, args);
    }
}
