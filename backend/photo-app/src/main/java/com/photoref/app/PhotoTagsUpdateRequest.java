package com.photoref.app;

import jakarta.validation.constraints.NotNull;

public record PhotoTagsUpdateRequest(@NotNull PhotoTagsPayload tags) {}
