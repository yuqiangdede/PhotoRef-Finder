package com.photoref.app;

import com.photoref.metadata.*;
import com.photoref.vector.ImageAnalysis;
import com.photoref.vector.VectorIndexClient;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.client.RestClient;

import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(properties = {
    "photo.inference-url=http://127.0.0.1:1",
    "photo.taxonomy-path=../../config/taxonomy.yml"
})
@org.springframework.context.annotation.Import(PhotoTagConfirmationIntegrationTest.VectorStubConfig.class)
class PhotoTagConfirmationIntegrationTest {
    private static final Path DATA_DIR = createTempDir("photoref-data-");
    private static final Path IMAGE_DIR = createTempDir("photoref-pics-");

    @Autowired PhotoCommandService commands;
    @Autowired PhotoRepository repository;

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry registry) {
        registry.add("photo.data-dir", () -> DATA_DIR.toString());
        registry.add("photo.image-dir", () -> IMAGE_DIR.toString());
    }

    @Test
    void addAndEditFlowTracksTagConfirmationState() throws Exception {
        MockMultipartFile autoImage = image("auto.png", Color.BLUE);
        AnalyzeResponse autoAnalysis = commands.analyze(autoImage);
        PhotoRecord autoSaved = commands.add(autoImage, new PhotoMetadataRequest(
            "自动保存", "摄影师A", null, null, null, "描述A",
            PhotoTagsPayload.empty(), autoAnalysis.token(), false
        ));
        assertThat(autoSaved.tagConfirmationStatus()).isEqualTo(TagConfirmationStatus.UNCONFIRMED);
        assertThat(repository.find(autoSaved.id()).orElseThrow().tagConfirmationStatus()).isEqualTo(TagConfirmationStatus.UNCONFIRMED);

        MockMultipartFile editedImage = image("edited.png", Color.RED);
        AnalyzeResponse editedAnalysis = commands.analyze(editedImage);
        PhotoRecord editedSaved = commands.add(editedImage, new PhotoMetadataRequest(
            "手工确认", "摄影师B", null, null, null, "描述B",
            new PhotoTagsPayload(Map.of("mood", List.of("孤独")), List.of("地铁站台")), editedAnalysis.token(), true
        ));
        assertThat(editedSaved.tagConfirmationStatus()).isEqualTo(TagConfirmationStatus.CONFIRMED);
        assertThat(repository.find(editedSaved.id()).orElseThrow().tagConfirmationStatus()).isEqualTo(TagConfirmationStatus.CONFIRMED);
        assertThat(repository.find(editedSaved.id()).orElseThrow().tags().customNames()).contains("地铁站台");

        PhotoListItem updated = commands.updateTags(autoSaved.id(), new PhotoTagsPayload(Map.of("scene", List.of("街道")), List.of("高架桥下")));
        assertThat(updated.tagConfirmationStatus()).isEqualTo(TagConfirmationStatus.CONFIRMED);
        assertThat(updated.tags().customs()).contains("高架桥下");
        assertThat(repository.find(autoSaved.id()).orElseThrow().tagConfirmationStatus()).isEqualTo(TagConfirmationStatus.CONFIRMED);

        assertThat(commands.listActive())
            .extracting(PhotoListItem::id, PhotoListItem::tagConfirmationStatus)
            .contains(
                org.assertj.core.groups.Tuple.tuple(autoSaved.id(), TagConfirmationStatus.CONFIRMED),
                org.assertj.core.groups.Tuple.tuple(editedSaved.id(), TagConfirmationStatus.CONFIRMED)
            );
    }

    private MockMultipartFile image(String name, Color color) throws Exception {
        BufferedImage image = new BufferedImage(32, 32, BufferedImage.TYPE_INT_RGB);
        Graphics2D graphics = image.createGraphics();
        try {
            graphics.setColor(color);
            graphics.fillRect(0, 0, 32, 32);
        } finally {
            graphics.dispose();
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return new MockMultipartFile("image", name, "image/png", out.toByteArray());
    }

    private static Path createTempDir(String prefix) {
        try { return Files.createTempDirectory(prefix).toAbsolutePath().normalize(); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }

    @TestConfiguration
    static class VectorStubConfig {
        @Bean
        @Primary
        VectorIndexClient vectors() {
            return new VectorIndexClient(RestClient.builder(), "http://127.0.0.1:1") {
                @Override
                public float[] encodeText(String text) {
                    return new float[]{0.3f, 0.4f};
                }

                @Override
                public ImageAnalysis analyzeImage(Path path) {
                    return new ImageAnalysis(
                        new float[]{0.1f, 0.2f},
                        new TagSet(Map.of("scene", List.of(new TagValue("街道", 0.95, "clip-zero-shot")))),
                        "model-a"
                    );
                }

                @Override
                public void upsert(String id, long vectorId, Map<EmbeddingKind, float[]> embeddings) {}

                @Override
                public void remove(String id, long vectorId) {}

                @Override
                public List<com.photoref.vector.IndexCandidate> search(float[] vector, List<String> kinds, int topK) {
                    return List.of();
                }

                @Override
                public Map<String, Object> health() {
                    return Map.of("status", "up");
                }
            };
        }
    }
}
