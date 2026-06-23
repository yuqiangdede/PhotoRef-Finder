package com.photoref.app;

import com.photoref.vector.VectorIndexClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.client.RestClient;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
    "photo.inference-url=http://127.0.0.1:1"
})
@org.springframework.context.annotation.Import(TaxonomyPromotionIntegrationTest.VectorStubConfig.class)
@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
class TaxonomyPromotionIntegrationTest {
    private static final Path DATA_DIR = createTempDir("photoref-promotion-data-");
    private static final Path IMAGE_DIR = createTempDir("photoref-promotion-pics-");
    private static final Path TAXONOMY_FILE = copyTaxonomy();

    @Autowired MockMvc mvc;

    @BeforeEach
    void resetTaxonomy() throws Exception {
        Files.copy(Path.of("..", "..", "config", "taxonomy.yml").toAbsolutePath().normalize(), TAXONOMY_FILE, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    }

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry registry) {
        registry.add("photo.data-dir", () -> DATA_DIR.toString());
        registry.add("photo.image-dir", () -> IMAGE_DIR.toString());
        registry.add("photo.taxonomy-path", () -> TAXONOMY_FILE.toString());
    }

    @Test
    void promotionEndpointAddsLabelAndRefreshesTaxonomyEndpoint() throws Exception {
        mvc.perform(post("/api/v1/taxonomy/promotions")
                .contentType(APPLICATION_JSON)
                .content("""
                    {"categoryKey":"mood","label":"共享测试标签","sourcePhotoId":"photo-1"}
                    """))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("added"))
            .andExpect(jsonPath("$.reloadedBackend").value(true))
            .andExpect(jsonPath("$.reloadedInference").value(true));

        mvc.perform(get("/api/v1/taxonomy"))
            .andExpect(status().isOk())
            .andExpect(content().string(org.hamcrest.Matchers.containsString("共享测试标签")));
    }

    @Test
    void promotionEndpointRejectsUnknownCategory() throws Exception {
        mvc.perform(post("/api/v1/taxonomy/promotions")
                .contentType(APPLICATION_JSON)
                .content("""
                    {"categoryKey":"missing","label":"无效标签"}
                    """))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("未知标签分类: missing"));
    }

    private static Path createTempDir(String prefix) {
        try { return Files.createTempDirectory(prefix).toAbsolutePath().normalize(); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }

    private static Path copyTaxonomy() {
        try {
            Path source = Path.of("..", "..", "config", "taxonomy.yml").toAbsolutePath().normalize();
            Path target = Files.createTempFile("photoref-taxonomy-integration-", ".yml");
            Files.copy(source, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            return target;
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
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
                public Map<String, Object> reloadTaxonomy() {
                    return Map.of("status", "ok", "categories", 1, "tags", 1);
                }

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
