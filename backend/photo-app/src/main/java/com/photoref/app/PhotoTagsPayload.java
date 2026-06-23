package com.photoref.app;

import java.util.*;

public record PhotoTagsPayload(Map<String, List<String>> categorized, List<String> customs) {
    public PhotoTagsPayload {
        categorized = freezeCategorized(categorized);
        customs = customs == null ? List.of() : List.copyOf(customs.stream().map(PhotoTagsPayload::clean).filter(value -> !value.isBlank()).toList());
    }

    public static PhotoTagsPayload empty() { return new PhotoTagsPayload(Map.of(), List.of()); }

    private static Map<String, List<String>> freezeCategorized(Map<String, List<String>> source) {
        if (source == null || source.isEmpty()) return Map.of();
        Map<String, List<String>> copy = new LinkedHashMap<>();
        source.forEach((category, labels) -> {
            List<String> clean = labels == null ? List.of() : labels.stream()
                .map(PhotoTagsPayload::clean)
                .filter(value -> !value.isBlank())
                .toList();
            if (!clean.isEmpty()) copy.put(category, List.copyOf(clean));
        });
        return Collections.unmodifiableMap(copy);
    }

    private static String clean(String value) { return value == null ? "" : value.trim(); }
}
