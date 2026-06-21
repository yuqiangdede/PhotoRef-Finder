package com.photoref.app;

import com.photoref.metadata.TagConfirmationStatus;

import java.time.Instant;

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
    PhotoTagsPayload tags,
    TagConfirmationStatus tagConfirmationStatus
) {}
