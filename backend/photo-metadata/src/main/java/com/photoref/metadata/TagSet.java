package com.photoref.metadata;

import java.util.*;

public record TagSet(Map<String, List<TagValue>> categories) {
    public TagSet {
        categories = categories == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(categories));
    }

    public static TagSet empty() { return new TagSet(Map.of()); }

    public List<String> names(String category) {
        return categories.getOrDefault(category, List.of()).stream().map(TagValue::name).toList();
    }

    public String searchableText() {
        return categories.entrySet().stream()
            .flatMap(entry -> entry.getValue().stream().map(tag -> entry.getKey() + "：" + tag.name()))
            .reduce((left, right) -> left + "；" + right).orElse("");
    }
}
