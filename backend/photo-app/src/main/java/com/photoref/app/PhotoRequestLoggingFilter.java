package com.photoref.app;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;

@Component
public class PhotoRequestLoggingFilter extends OncePerRequestFilter {
    public static final String REQUEST_ID_HEADER = "X-PhotoRef-Request-Id";
    private static final Logger log = LoggerFactory.getLogger(PhotoRequestLoggingFilter.class);

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/v1/photos");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        String requestId = normalizeRequestId(request.getHeader(REQUEST_ID_HEADER));
        long startedAt = System.nanoTime();
        response.setHeader(REQUEST_ID_HEADER, requestId);
        MDC.put("photoRequestId", requestId);
        log.info("PhotoRef request started requestId={} method={} uri={} contentType={} contentLength={} origin={} userAgent={}",
            requestId, request.getMethod(), request.getRequestURI(), request.getContentType(), request.getContentLengthLong(),
            request.getHeader("Origin"), request.getHeader("User-Agent"));
        try {
            chain.doFilter(request, response);
        } catch (Exception e) {
            log.error("PhotoRef request failed requestId={} method={} uri={} exception={}",
                requestId, request.getMethod(), request.getRequestURI(), e.toString(), e);
            throw e;
        } finally {
            long elapsedMs = (System.nanoTime() - startedAt) / 1_000_000;
            log.info("PhotoRef request completed requestId={} method={} uri={} status={} elapsedMs={}",
                requestId, request.getMethod(), request.getRequestURI(), response.getStatus(), elapsedMs);
            MDC.remove("photoRequestId");
        }
    }

    private String normalizeRequestId(String value) {
        if (value != null && value.matches("[A-Za-z0-9._-]{1,100}")) return value;
        return UUID.randomUUID().toString();
    }
}
