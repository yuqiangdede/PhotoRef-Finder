package com.photoref.app;

import com.photoref.storage.PhotoStorageService;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.*;

@Configuration
public class WebConfig implements WebMvcConfigurer {
    private final PhotoStorageService storage;
    public WebConfig(PhotoStorageService storage) { this.storage = storage; }
    @Override public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/media/**").addResourceLocations(storage.imageRoot().toUri().toString());
    }
    @Override public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
            .allowedOriginPatterns("http://localhost:3000", "http://127.0.0.1:3000", "chrome-extension://*", "edge-extension://*")
            .allowedMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
            .allowedHeaders("*")
            .exposedHeaders(PhotoRequestLoggingFilter.REQUEST_ID_HEADER);
    }
}
