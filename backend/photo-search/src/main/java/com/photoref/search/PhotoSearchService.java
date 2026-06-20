package com.photoref.search;

import com.photoref.metadata.*;
import com.photoref.rerank.*;
import com.photoref.tagging.TaggingService;
import com.photoref.vector.*;
import org.springframework.stereotype.Service;
import java.nio.file.Path;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class PhotoSearchService {
    private final PhotoRepository repository;
    private final TaggingService tagging;
    private final VectorIndexClient vectors;
    private final RerankService rerank;

    public PhotoSearchService(PhotoRepository repository, TaggingService tagging, VectorIndexClient vectors, RerankService rerank) {
        this.repository = repository; this.tagging = tagging; this.vectors = vectors; this.rerank = rerank;
    }

    public SearchResult searchText(String text, int limit) {
        TagSet tags = tagging.analyzeText(text);
        float[] vector = vectors.encodeText(text);
        List<IndexCandidate> candidates = vectors.search(vector, List.of("image", "caption", "tag_text"), 200);
        return assemble(tags, "已从文字中识别摄影语言并完成混合检索", candidates, limit, false);
    }

    public SearchResult searchImage(Path image, int limit) {
        ImageAnalysis analysis = vectors.analyzeImage(image);
        List<IndexCandidate> candidates = vectors.search(analysis.vector(), List.of("image"), 200);
        return assemble(analysis.tags(), "已识别图片的场景、光影、构图和空间关系", candidates, limit, true);
    }

    private SearchResult assemble(TagSet tags, String summary, List<IndexCandidate> candidates, int limit, boolean imageQuery) {
        Map<String, IndexCandidate> byId = candidates.stream().collect(Collectors.toMap(IndexCandidate::id, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        List<RankedPhoto> ranked = repository.findActive(byId.keySet()).stream()
            .map(photo -> rerank.rank(photo, tags, byId.get(photo.id()).scores(), imageQuery))
            .sorted(Comparator.comparingDouble(RankedPhoto::score).reversed()).limit(Math.max(1, Math.min(20, limit))).toList();
        return new SearchResult(tags, summary, ranked);
    }
}
