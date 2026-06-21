package com.photoref.metadata;

import java.time.Instant;

public record PhotoRecord(
    String id, long vectorId, String title, String photographer, String yearText,
    String sourceUrl, String copyrightStatus, String description, String storagePath,
    String sha256, PhotoStatus status, Instant createdAt, Instant deletedAt, TagSet tags, TagConfirmationStatus tagConfirmationStatus
) {}
