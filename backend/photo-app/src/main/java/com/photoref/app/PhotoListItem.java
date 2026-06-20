package com.photoref.app;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * List view DTO returned by {@code GET /api/v1/photos}.
 * Mirrors the fields the frontend needs from a search {@code ResultItem}, so the
 * manage page does not have to re-derive the image URL from {@code storagePath}.
 */
public record PhotoListItem(
    String id,
    String title,
    String photographer,
    String yearText,
    String sourceUrl,
    String copyrightStatus,
    String imageUrl,
    Instant createdAt,
    Map<String, List<String>> tags
) {}
