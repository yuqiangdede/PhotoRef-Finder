package com.photoref.app;

import java.util.List;

public record DuplicateCleanupResponse(
    double similarityThreshold,
    int exactGroupCount,
    int nearGroupCount,
    int plannedDeleteCount,
    int deletedCount,
    List<DuplicatePhotoGroup> groups
) {}
