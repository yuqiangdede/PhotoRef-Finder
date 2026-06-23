package com.photoref.app;

import com.photoref.tagging.ControlledTaxonomy;
import com.photoref.vector.VectorIndexClient;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;

class TaxonomyPromotionServiceTest {
    @Test
    void promotionAppendsNewLabelAndKeepsDuplicatesOut() throws Exception {
        Path taxonomyFile = copyTaxonomy();
        ControlledTaxonomy taxonomy = new ControlledTaxonomy(taxonomyFile.toString());
        taxonomy.afterPropertiesSet();
        TaxonomyPromotionService service = new TaxonomyPromotionService(taxonomy, new StubVectors());

        TaxonomyPromotionResponse first = service.promote(new TaxonomyPromotionRequest("mood", "测试标签", "photo-1"));
        TaxonomyPromotionResponse second = service.promote(new TaxonomyPromotionRequest("mood", "测试标签", "photo-2"));
        TaxonomyPromotionResponse third = service.promote(new TaxonomyPromotionRequest("style", "测试标签", "photo-3"));

        assertThat(first.status()).isEqualTo("added");
        assertThat(second.status()).isEqualTo("already_exists");
        assertThat(third.status()).isEqualTo("already_exists");
        assertThat(third.categoryKey()).isEqualTo("mood");
        assertThat(taxonomy.labels().get("mood")).contains("测试标签");
        assertThat(taxonomy.labels().get("style")).doesNotContain("测试标签");
        assertThat(Files.readString(taxonomyFile)).contains("测试标签");
    }

    @Test
    void promotionSerializesConcurrentWrites() throws Exception {
        Path taxonomyFile = copyTaxonomy();
        ControlledTaxonomy taxonomy = new ControlledTaxonomy(taxonomyFile.toString());
        taxonomy.afterPropertiesSet();
        TaxonomyPromotionService service = new TaxonomyPromotionService(taxonomy, new StubVectors());

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<TaxonomyPromotionResponse> first = pool.submit(() -> promoteAfterSignal(service, ready, start, "并发标签一"));
            Future<TaxonomyPromotionResponse> second = pool.submit(() -> promoteAfterSignal(service, ready, start, "并发标签二"));
            ready.await(5, TimeUnit.SECONDS);
            start.countDown();

            assertThat(first.get(10, TimeUnit.SECONDS).status()).isEqualTo("added");
            assertThat(second.get(10, TimeUnit.SECONDS).status()).isEqualTo("added");
            assertThat(taxonomy.labels().get("mood")).contains("并发标签一", "并发标签二");
        } finally {
            pool.shutdownNow();
        }
    }

    private static TaxonomyPromotionResponse promoteAfterSignal(
        TaxonomyPromotionService service, CountDownLatch ready, CountDownLatch start, String label
    ) throws Exception {
        ready.countDown();
        start.await(5, TimeUnit.SECONDS);
        return service.promote(new TaxonomyPromotionRequest("mood", label, null));
    }

    private static Path copyTaxonomy() throws Exception {
        Path source = Path.of("..", "..", "config", "taxonomy.yml").toAbsolutePath().normalize();
        Path target = Files.createTempFile("photoref-taxonomy-", ".yml");
        Files.copy(source, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        return target;
    }

    static class StubVectors extends VectorIndexClient {
        StubVectors() {
            super(RestClient.builder(), "http://127.0.0.1:1");
        }

        @Override
        public Map<String, Object> reloadTaxonomy() {
            return Map.of("status", "ok", "categories", 1, "tags", 1);
        }
    }
}
