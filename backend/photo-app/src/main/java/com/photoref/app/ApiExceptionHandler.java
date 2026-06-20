package com.photoref.app;

import com.photoref.storage.InvalidImageException;
import com.photoref.vector.InferenceUnavailableException;
import org.springframework.http.*;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;
import java.util.Map;

@RestControllerAdvice
public class ApiExceptionHandler {
    @ExceptionHandler({InvalidImageException.class, IllegalArgumentException.class, MethodArgumentNotValidException.class})
    ResponseEntity<Map<String, Object>> badRequest(Exception e) { return error(HttpStatus.BAD_REQUEST, e.getMessage()); }
    @ExceptionHandler(DuplicatePhotoException.class)
    ResponseEntity<Map<String, Object>> duplicate(Exception e) { return error(HttpStatus.CONFLICT, e.getMessage()); }
    @ExceptionHandler(PhotoNotFoundException.class)
    ResponseEntity<Map<String, Object>> notFound(Exception e) { return error(HttpStatus.NOT_FOUND, e.getMessage()); }
    @ExceptionHandler(InferenceUnavailableException.class)
    ResponseEntity<Map<String, Object>> unavailable(Exception e) { return error(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage()); }
    private ResponseEntity<Map<String, Object>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).body(Map.of("status", status.value(), "error", status.getReasonPhrase(), "message", message == null ? "请求失败" : message, "timestamp", Instant.now().toString()));
    }
}
