package com.photoref.app;

import com.photoref.metadata.TagConfirmationStatus;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class PhotoDuplicateScannerTest {
    private final PhotoDuplicateScanner scanner = new PhotoDuplicateScanner();

    @Test
    void exactDuplicatesKeepLatestRecord() {
        List<DuplicatePhotoCandidate> photos = List.of(
            candidate("older", "sha-1", instant("2026-06-20T10:00:00Z"), new float[]{1f, 0f}),
            candidate("newer", "sha-1", instant("2026-06-20T11:00:00Z"), new float[]{0f, 1f}),
            candidate("unique", "sha-2", instant("2026-06-20T12:00:00Z"), new float[]{0.7f, 0.7f})
        );

        DuplicateScanResult result = scanner.scan(photos, 0.96);

        assertThat(result.exactGroupCount()).isEqualTo(1);
        assertThat(result.nearGroupCount()).isZero();
        assertThat(result.plannedDeleteCount()).isEqualTo(1);
        assertThat(result.groups()).hasSize(1);
        assertThat(result.groups().get(0).kind()).isEqualTo("EXACT");
        assertThat(result.groups().get(0).keeper().id()).isEqualTo("newer");
        assertThat(result.groups().get(0).duplicates()).extracting(entry -> entry.photo().id()).containsExactly("older");
    }

    @Test
    void nearDuplicatesClusterTransitively() {
        List<DuplicatePhotoCandidate> photos = List.of(
            candidate("a", "sha-a", instant("2026-06-20T10:00:00Z"), unitVector(0)),
            candidate("b", "sha-b", instant("2026-06-20T11:00:00Z"), unitVector(10)),
            candidate("c", "sha-c", instant("2026-06-20T12:00:00Z"), unitVector(20)),
            candidate("d", "sha-d", instant("2026-06-20T13:00:00Z"), unitVector(60))
        );

        DuplicateScanResult result = scanner.scan(photos, 0.97);

        assertThat(result.exactGroupCount()).isZero();
        assertThat(result.nearGroupCount()).isEqualTo(1);
        assertThat(result.plannedDeleteCount()).isEqualTo(2);
        assertThat(result.groups()).hasSize(1);
        DuplicatePhotoGroup group = result.groups().get(0);
        assertThat(group.kind()).isEqualTo("NEAR");
        assertThat(group.keeper().id()).isEqualTo("c");
        assertThat(group.duplicates()).extracting(entry -> entry.photo().id()).containsExactlyInAnyOrder("a", "b");
    }

    @Test
    void cosineSimilarityTreatsBoundaryAndMissesCorrectly() {
        double threshold = 0.97;
        double hit = PhotoDuplicateScanner.cosineSimilarity(unitVector(0), unitVector(14));
        double miss = PhotoDuplicateScanner.cosineSimilarity(unitVector(0), unitVector(16));

        assertThat(hit).isGreaterThanOrEqualTo(threshold);
        assertThat(miss).isLessThan(threshold);
    }

    private static DuplicatePhotoCandidate candidate(String id, String sha, Instant createdAt, float[] vector) {
        PhotoListItem item = new PhotoListItem(
            id, "标题-" + id, "摄影师", null, null, null, "/media/" + id + ".jpg",
            createdAt, PhotoTagsPayload.empty(), TagConfirmationStatus.CONFIRMED
        );
        return new DuplicatePhotoCandidate(
            new com.photoref.metadata.PhotoRecord(id, 1L, item.title(), item.photographer(), item.yearText(), item.sourceUrl(),
                item.copyrightStatus(), "", "/storage/" + id + ".jpg", sha, com.photoref.metadata.PhotoStatus.ACTIVE,
                createdAt, null, com.photoref.metadata.TagSet.empty(), TagConfirmationStatus.CONFIRMED),
            item,
            vector
        );
    }

    private static float[] unitVector(double degrees) {
        double radians = Math.toRadians(degrees);
        return new float[]{(float) Math.cos(radians), (float) Math.sin(radians)};
    }

    private static Instant instant(String value) {
        return Instant.parse(value);
    }
}
