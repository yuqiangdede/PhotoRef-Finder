package com.photoref.tagging;

import com.photoref.metadata.*;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class TaggingService {
    private final ControlledTaxonomy taxonomy;

    public TaggingService(ControlledTaxonomy taxonomy) { this.taxonomy = taxonomy; }

    public TagSet analyzeText(String text) {
        String normalized = text == null ? "" : text.trim().toLowerCase(Locale.ROOT);
        Map<String, List<TagValue>> result = new LinkedHashMap<>();
        taxonomy.labels().forEach((category, labels) -> {
            List<TagValue> matched = labels.stream()
                .filter(normalized::contains)
                .map(name -> new TagValue(name, 1.0, "text-rule"))
                .toList();
            if (!matched.isEmpty()) result.put(category, matched);
        });
        applySynonyms(normalized, result);
        return new TagSet(result);
    }

    public TagSet merge(TagSet automatic, Map<String, List<String>> manual) {
        return merge(automatic, manual, List.of());
    }

    public TagSet merge(TagSet automatic, Map<String, List<String>> manualCategorized, List<String> manualCustoms) {
        TagSet base = automatic == null ? TagSet.empty() : automatic;
        Map<String, List<TagValue>> merged = new LinkedHashMap<>(base.categories());
        if (manualCategorized != null) manualCategorized.forEach((category, names) -> {
            if (!taxonomy.labels().containsKey(category)) throw new IllegalArgumentException("未知标签分类: " + category);
            LinkedHashMap<String, TagValue> values = new LinkedHashMap<>();
            merged.getOrDefault(category, List.of()).forEach(value -> values.put(value.name(), value));
            for (String name : nullSafe(names)) {
                String clean = name == null ? "" : name.trim();
                if (!clean.isEmpty()) values.put(clean, new TagValue(clean, 1.0, "manual"));
            }
            merged.put(category, List.copyOf(values.values()));
        });

        LinkedHashMap<String, TagValue> customs = new LinkedHashMap<>();
        base.customs().forEach(value -> customs.put(value.name(), value));
        for (String name : nullSafe(manualCustoms)) {
            String clean = name == null ? "" : name.trim();
            if (!clean.isEmpty()) customs.put(clean, new TagValue(clean, 1.0, "manual"));
        }
        // Manual custom labels remain photo-scoped business data in SQLite/debug JSON.
        // They bypass taxonomy validation until the user explicitly promotes one into
        // the shared taxonomy with a chosen category.
        return new TagSet(merged, List.copyOf(customs.values()));
    }

    private List<String> nullSafe(List<String> values) {
        return values == null ? List.of() : values;
    }

    private void applySynonyms(String text, Map<String, List<TagValue>> result) {
        addIf(text, result, "scene", "地下车场", "地下车库");
        addIf(text, result, "subject", "一个人", "单人");
        addIf(text, result, "subject", "独自", "单人");
        addIf(text, result, "lighting", "昏暗", "低照度");
        addIf(text, result, "lighting", "暗光", "低照度");
        addIf(text, result, "color", "灰暗", "低饱和");
        addIf(text, result, "spatial", "空旷", "开放空间");
        addIf(text, result, "weatherTime", "雨夜", "雨天");
        addIf(text, result, "weatherTime", "雨夜", "夜晚");
    }

    private void addIf(String text, Map<String, List<TagValue>> result, String category, String token, String label) {
        if (!text.contains(token)) return;
        List<TagValue> values = new ArrayList<>(result.getOrDefault(category, List.of()));
        if (values.stream().noneMatch(value -> value.name().equals(label))) values.add(new TagValue(label, 0.95, "text-synonym"));
        result.put(category, values);
    }
}
