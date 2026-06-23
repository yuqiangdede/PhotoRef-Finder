package com.photoref.vector;

import com.photoref.metadata.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.*;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.*;

import java.nio.file.Path;
import java.util.*;

@Service
public class VectorIndexClient {
    private final RestClient client;

    public VectorIndexClient(RestClient.Builder builder, @Value("${photo.inference-url:http://127.0.0.1:8001}") String baseUrl) {
        SimpleClientHttpRequestFactory requests = new SimpleClientHttpRequestFactory();
        requests.setConnectTimeout(5_000);
        requests.setReadTimeout(300_000);
        this.client = builder.baseUrl(baseUrl).requestFactory(requests).build();
    }

    public float[] encodeText(String text) {
        try {
            TextEmbedding response = client.post().uri("/internal/v1/embed/text")
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("text", text)).retrieve().body(TextEmbedding.class);
            if (response == null || response.vector() == null) throw new InferenceUnavailableException("推理服务返回空文本向量");
            return response.vector();
        } catch (RestClientException e) { throw unavailable(e); }
    }

    public ImageAnalysis analyzeImage(Path path) {
        try {
            LinkedMultiValueMap<String, Object> parts = new LinkedMultiValueMap<>();
            parts.add("image", new FileSystemResource(path));
            ImageAnalysis response = client.post().uri("/internal/v1/analyze/image")
                .contentType(MediaType.MULTIPART_FORM_DATA).body(parts).retrieve().body(ImageAnalysis.class);
            if (response == null || response.vector() == null) throw new InferenceUnavailableException("推理服务返回空图片向量");
            return response;
        } catch (RestClientException e) { throw unavailable(e); }
    }

    public void upsert(String id, long vectorId, Map<EmbeddingKind, float[]> embeddings) {
        Map<String, float[]> vectors = new LinkedHashMap<>();
        embeddings.forEach((kind, vector) -> vectors.put(kind.name().toLowerCase(Locale.ROOT), vector));
        post("/internal/v1/index/upsert", Map.of("id", id, "vectorId", vectorId, "vectors", vectors));
    }

    public void remove(String id, long vectorId) {
        post("/internal/v1/index/remove", Map.of("id", id, "vectorId", vectorId));
    }

    public List<IndexCandidate> search(float[] vector, List<String> kinds, int topK) {
        try {
            SearchResponse response = client.post().uri("/internal/v1/index/search")
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("vector", vector, "kinds", kinds, "topK", topK))
                .retrieve().body(SearchResponse.class);
            return response == null || response.results() == null ? List.of() : response.results();
        } catch (RestClientException e) { throw unavailable(e); }
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> health() {
        try {
            Map<String, Object> response = client.get().uri("/internal/v1/health").retrieve().body(Map.class);
            return response == null ? Map.of("status", "down") : response;
        } catch (RestClientException e) { return Map.of("status", "down", "detail", e.getMessage()); }
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> reloadTaxonomy() {
        try {
            Map<String, Object> response = client.post().uri("/internal/v1/taxonomy/reload")
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of())
                .retrieve()
                .body(Map.class);
            return response == null ? Map.of() : response;
        } catch (RestClientException e) { throw unavailable(e); }
    }

    private void post(String uri, Object body) {
        try { client.post().uri(uri).contentType(MediaType.APPLICATION_JSON).body(body).retrieve().toBodilessEntity(); }
        catch (RestClientException e) { throw unavailable(e); }
    }

    private InferenceUnavailableException unavailable(Exception cause) {
        return new InferenceUnavailableException("本地 Chinese-CLIP/FAISS 服务不可用", cause);
    }

    private record TextEmbedding(float[] vector, String modelId) {}
    private record SearchResponse(List<IndexCandidate> results) {}
}
