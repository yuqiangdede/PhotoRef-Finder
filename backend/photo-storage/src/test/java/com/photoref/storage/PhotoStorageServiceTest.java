package com.photoref.storage;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.*;
import java.time.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PhotoStorageServiceTest {
    @TempDir Path tempDir;

    @Test
    void publishStoresImagesUnderDateFolders() throws Exception {
        PhotoStorageService storage = serviceAt("2026-06-20T10:15:00Z");
        Path stagedPath = Files.writeString(tempDir.resolve("upload.jpg"), "fake image bytes");
        StagedImage staged = new StagedImage(stagedPath, "sha", "jpg");

        Path published = storage.publish(staged, "69623649-7c2c-40bf-bf6b-5846c9072e3e");

        assertThat(published).exists();
        assertThat(storage.toStoredPath(published)).isEqualTo("2026/06/20/69623649-7c2c-40bf-bf6b-5846c9072e3e.jpg");
        assertThat(tempDir.resolve("pics/69")).doesNotExist();
    }

    @Test
    void deletePublishedRemovesDateFolderImage() throws Exception {
        PhotoStorageService storage = serviceAt("2026-06-20T10:15:00Z");
        Path published = storage.publish(new StagedImage(Files.writeString(tempDir.resolve("upload.jpg"), "bytes"), "sha", "jpg"),
            "07f3c868-00b3-4c7d-913e-e618c9b092d4");
        String storedPath = storage.toStoredPath(published);

        storage.deletePublished(storedPath);

        assertThat(published).doesNotExist();
    }

    @Test
    void moveImageToTrashWorksWithDateFolderImage() throws Exception {
        PhotoStorageService storage = serviceAt("2026-06-20T10:15:00Z");
        String id = "08f11f89-ead8-4412-af58-1ef1d8537999";
        Path published = storage.publish(new StagedImage(Files.writeString(tempDir.resolve("upload.jpg"), "bytes"), "sha", "jpg"), id);

        Path trash = storage.moveImageToTrash(storage.toStoredPath(published), id);

        assertThat(published).doesNotExist();
        assertThat(trash).exists();
        assertThat(trash.getFileName().toString()).isEqualTo(id + "-" + id + ".jpg");
    }

    @Test
    void deletePublishedRejectsTraversalPath() {
        PhotoStorageService storage = serviceAt("2026-06-20T10:15:00Z");

        assertThatThrownBy(() -> storage.deletePublished("../outside.jpg"))
            .isInstanceOf(IllegalArgumentException.class)
            .hasMessageContaining("非法图片路径");
    }

    private PhotoStorageService serviceAt(String instant) {
        return new PhotoStorageService(
            tempDir.resolve("data").toString(),
            tempDir.resolve("pics").toString(),
            "UTC",
            Clock.fixed(Instant.parse(instant), ZoneOffset.UTC)
        );
    }
}
