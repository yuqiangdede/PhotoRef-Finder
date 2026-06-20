package com.photoref.app;

import jakarta.validation.constraints.NotNull;

import java.util.List;
import java.util.Map;

public record PhotoTagsUpdateRequest(@NotNull Map<String, List<String>> tags) {}
