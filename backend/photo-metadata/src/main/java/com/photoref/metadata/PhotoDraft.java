package com.photoref.metadata;

public record PhotoDraft(
    String id, long vectorId, String title, String photographer, String yearText,
    String sourceUrl, String copyrightStatus, String description, String storagePath,
    String sha256, TagSet tags, TagConfirmationStatus tagConfirmationStatus
) {}
