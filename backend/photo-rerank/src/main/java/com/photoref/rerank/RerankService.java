package com.photoref.rerank;

import com.photoref.metadata.*;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class RerankService {
    private static final Map<String, Double> TAG_WEIGHTS = Map.ofEntries(
        Map.entry("scene", .12), Map.entry("subject", .12), Map.entry("lighting", .11), Map.entry("color", .08),
        Map.entry("composition", .11), Map.entry("mood", .10), Map.entry("style", .08), Map.entry("spatial", .08),
        Map.entry("theme", .08), Map.entry("activity", .07), Map.entry("element", .05)
    );
    private static final Set<String> LANGUAGE = Set.of("lighting", "color", "composition", "style", "spatial", "viewpoint", "depth", "geometry");

    public RankedPhoto rank(PhotoRecord photo, TagSet query, Map<String, Double> vectorScores, boolean imageQuery) {
        double vector = imageQuery
            ? vectorScores.getOrDefault("image", 0d)
            : .60 * vectorScores.getOrDefault("image", 0d) + .25 * vectorScores.getOrDefault("caption", 0d) + .15 * vectorScores.getOrDefault("tag_text", 0d);
        double tags = TAG_WEIGHTS.entrySet().stream().mapToDouble(entry -> entry.getValue() * categoryScore(query, photo.tags(), entry.getKey())).sum();
        double language = LANGUAGE.stream().mapToDouble(category -> categoryScore(query, photo.tags(), category)).average().orElse(0);
        double score = imageQuery ? .60 * vector + .25 * tags + .15 * language : .55 * vector + .30 * tags + .15 * language;
        Map<String, Double> breakdown = new LinkedHashMap<>();
        breakdown.put("vector", round(vector)); breakdown.put("tags", round(tags)); breakdown.put("photographyLanguage", round(language));
        TAG_WEIGHTS.keySet().forEach(category -> breakdown.put(category, round(categoryScore(query, photo.tags(), category))));
        return new RankedPhoto(photo, round(score), breakdown, matched(query, photo.tags()));
    }

    private double categoryScore(TagSet query, TagSet reference, String category) {
        List<TagValue> left = query.categories().getOrDefault(category, List.of());
        List<TagValue> right = reference.categories().getOrDefault(category, List.of());
        if (left.isEmpty() || right.isEmpty()) return 0;
        double matched = left.stream().mapToDouble(q -> right.stream().filter(r -> r.name().equals(q.name()))
            .mapToDouble(r -> q.confidence() * r.confidence()).max().orElse(0)).sum();
        return Math.min(1, matched / Math.max(left.size(), right.size()));
    }

    private TagSet matched(TagSet query, TagSet reference) {
        Map<String, List<TagValue>> result = new LinkedHashMap<>();
        query.categories().keySet().forEach(category -> {
            Set<String> names = new HashSet<>(reference.names(category));
            List<TagValue> values = query.categories().getOrDefault(category, List.of()).stream().filter(tag -> names.contains(tag.name())).toList();
            if (!values.isEmpty()) result.put(category, values);
        });
        return new TagSet(result);
    }

    private double round(double value) { return Math.round(Math.max(0, Math.min(1, value)) * 10000d) / 10000d; }
}
