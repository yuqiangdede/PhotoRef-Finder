package com.photoref.app;

import com.photoref.metadata.PhotoRepository;
import com.photoref.vector.VectorIndexClient;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@RestController
public class HealthController {
    private final JdbcTemplate jdbc; private final PhotoRepository photos; private final VectorIndexClient vectors;
    public HealthController(JdbcTemplate jdbc, PhotoRepository photos, VectorIndexClient vectors) { this.jdbc = jdbc; this.photos = photos; this.vectors = vectors; }
    @GetMapping("/api/v1/health")
    public Map<String, Object> health() {
        boolean database = jdbc.queryForObject("select 1", Integer.class) == 1;
        Map<String, Object> inference = vectors.health();
        long active = photos.activeCount();
        long indexed = indexCount(inference);
        boolean countsMatch = indexed == active;
        boolean ok = database && "ok".equals(inference.get("status")) && countsMatch;
        return Map.of("status", ok ? "ok" : "degraded", "database", database, "activePhotos", active, "indexCountMatches", countsMatch, "inference", inference);
    }

    @SuppressWarnings("unchecked")
    private long indexCount(Map<String, Object> inference) {
        Object index = inference.get("index");
        if (!(index instanceof Map<?, ?> values)) return -1;
        Object count = values.get("itemCount");
        return count instanceof Number number ? number.longValue() : -1;
    }
}
