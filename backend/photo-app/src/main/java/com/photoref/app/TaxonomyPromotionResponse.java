package com.photoref.app;

public record TaxonomyPromotionResponse(
    String categoryKey,
    String label,
    String status,
    boolean reloadedBackend,
    boolean reloadedInference,
    String inferenceMessage
) {}
