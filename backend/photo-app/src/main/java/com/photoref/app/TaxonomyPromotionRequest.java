package com.photoref.app;

import jakarta.validation.constraints.NotBlank;

public record TaxonomyPromotionRequest(
    @NotBlank String categoryKey,
    @NotBlank String label,
    String sourcePhotoId
) {}
