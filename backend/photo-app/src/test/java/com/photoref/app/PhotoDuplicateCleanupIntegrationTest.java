package com.photoref.app;

import com.photoref.metadata.*;
import com.photoref.vector.ImageAnalysis;
import com.photoref.vector.VectorIndexClient;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
    "photo.inference-url=http://127.0.0.1:1",
    "photo.taxonomy-path=../../config/taxonomy.yml",
    "photo.duplicate-similarity-threshold=0.96"
})
@AutoConfigureMockMvc
@org.springframework.context.annotation.Import(PhotoDuplicateCleanupIntegrationTest.VectorStubConfig.class)
class PhotoDuplicateCleanupIntegrationTest {
    private static final Path DATA_DIR = createTempDir("photoref-dedup-data-");
    private static final Path IMAGE_DIR = createTempDir("photoref-dedup-pics-");

    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    @Autowired PhotoCommandService commands;

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry registry) {
        registry.add("photo.data-dir", () -> DATA_DIR.toString());
        registry.add("photo.image-dir", () -> IMAGE_DIR.toString());
    }

    @Test
    void previewAndCleanupNearDuplicatesThroughEndpoints() throws Exception {
        addPhoto("remove.png", new Color(248, 52, 0), "删除");
        addPhoto("keep.png", new Color(255, 0, 0), "保留");
        addPhoto("unique.png", new Color(0, 0, 255), "唯一");

        mvc.perform(get("/api/v1/photos/duplicates/preview"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.exactGroupCount").value(0))
            .andExpect(jsonPath("$.nearGroupCount").value(1))
            .andExpect(jsonPath("$.plannedDeleteCount").value(1))
            .andExpect(jsonPath("$.groups[0].kind").value("NEAR"));

        mvc.perform(post("/api/v1/photos/duplicates/cleanup"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.deletedCount").value(1))
            .andExpect(jsonPath("$.plannedDeleteCount").value(1));

        assertThat(commands.listActive()).hasSize(2);

        mvc.perform(post("/api/v1/photos/duplicates/cleanup"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.deletedCount").value(0))
            .andExpect(jsonPath("$.plannedDeleteCount").value(0));
    }

    private void addPhoto(String name, Color color, String title) throws Exception {
        MockMultipartFile image = image(name, color);
        AnalyzeResponse analysis = commands.analyze(image);
        commands.add(image, new PhotoMetadataRequest(
            title, "摄影师", null, null, null, "描述-" + title, PhotoTagsPayload.empty(), analysis.token(), false
        ));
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
                    try {
                        BufferedImage image = ImageIO.read(path.toFile());
                        if (image == null) throw new IllegalStateException("invalid image");
                        double red = 0.0;
                        double green = 0.0;
                        double blue = 0.0;
                        int pixels = image.getWidth() * image.getHeight();
                        for (int y = 0; y < image.getHeight(); y++) {
                            for (int x = 0; x < image.getWidth(); x++) {
                                Color color = new Color(image.getRGB(x, y));
                                red += color.getRed();
                                green += color.getGreen();
                                blue += color.getBlue();
                            }
                        }
                        float[] vector = normalize(new float[]{(float) red / pixels, (float) green / pixels, (float) blue / pixels});
                        return new ImageAnalysis(vector, TagSet.empty(), "model-a");
                    } catch (Exception e) {
                        throw new IllegalStateException(e);
                    }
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

                private float[] normalize(float[] values) {
                    double norm = 0.0;
                    for (float value : values) norm += value * value;
                    norm = Math.sqrt(norm);
                    float[] normalized = new float[values.length];
                    for (int index = 0; index < values.length; index++) normalized[index] = (float) (values[index] / norm);
                    return normalized;
                }
            };
        }
    }
}
