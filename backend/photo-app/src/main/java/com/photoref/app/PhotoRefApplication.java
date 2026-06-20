package com.photoref.app;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@EnableScheduling
@SpringBootApplication(scanBasePackages = "com.photoref")
public class PhotoRefApplication {
    public static void main(String[] args) { SpringApplication.run(PhotoRefApplication.class, args); }
}
