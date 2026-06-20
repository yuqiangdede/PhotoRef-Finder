package com.photoref.app;

import java.util.List;
import java.util.Map;

/**
 * Response of {@code POST /api/v1/photos/analyze}.
 *
 * <p>{@code tags} intentionally uses the same flat {@code category -> [label]} shape as the
 * search and manage list APIs, so the frontend does not need a second TagSet decoder just for
 * the pre-save analysis dialog.
 *
 * <p>{@code token} lets the subsequent {@code POST /api/v1/photos} call reuse the
 * already-computed CLIP analysis instead of re-running it (the inference service
 * can take minutes on CPU). The token is single-use: the add flow consumes it
 * from the staging cache. If the token is missing or expired, the add flow falls
 * back to a fresh analysis.
 */
public record AnalyzeResponse(Map<String, List<String>> tags, String modelId, String token) {}
