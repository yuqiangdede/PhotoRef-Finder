package com.photoref.app;

import jakarta.validation.constraints.NotBlank;

public record PhotoMetadataRequest(
    @NotBlank String title,
    @NotBlank String photographer,
    String yearText,
    String sourceUrl,
    String copyrightStatus,
    @NotBlank String description,
    PhotoTagsPayload manualTags,
    String analysisToken,
    boolean tagsEdited
) {}
