package com.photoref.app;

import java.util.List;

record DuplicateScanResult(
    double similarityThreshold,
    int exactGroupCount,
    int nearGroupCount,
    int plannedDeleteCount,
    List<DuplicatePhotoGroup> groups
) {
    DuplicateCleanupResponse toResponse(int deletedCount) {
        return new DuplicateCleanupResponse(similarityThreshold, exactGroupCount, nearGroupCount, plannedDeleteCount, deletedCount, groups);
    }
}
