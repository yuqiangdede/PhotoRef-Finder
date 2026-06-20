package com.photoref.app;

import com.photoref.metadata.TagSet;

/**
 * Response of {@code POST /api/v1/photos/analyze}.
 *
 * <p>{@code token} lets the subsequent {@code POST /api/v1/photos} call reuse the
 * already-computed CLIP analysis instead of re-running it (the inference service
 * can take minutes on CPU). The token is single-use: the add flow consumes it
 * from the staging cache. If the token is missing or expired, the add flow falls
 * back to a fresh analysis.
 */
public record AnalyzeResponse(TagSet tags, String modelId, String token) {}
