package com.photoref.metadata;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.*;
import java.util.stream.Stream;

public record TagSet(Map<String, List<TagValue>> categories, List<TagValue> customs) {
    @JsonCreator
    public TagSet(@JsonProperty("categories") Map<String, List<TagValue>> categories,
                  @JsonProperty("customs") List<TagValue> customs) {
        this.categories = freezeCategories(categories);
        this.customs = customs == null ? List.of() : List.copyOf(customs);
    }

    public TagSet(Map<String, List<TagValue>> categories) {
        this(categories, List.of());
    }

    public static TagSet empty() { return new TagSet(Map.of(), List.of()); }

    public List<String> names(String category) {
        return categories.getOrDefault(category, List.of()).stream().map(TagValue::name).toList();
    }

    public List<String> customNames() {
        return customs.stream().map(TagValue::name).toList();
    }

    public String searchableText() {
        return Stream.concat(
                categories.entrySet().stream()
                    .flatMap(entry -> entry.getValue().stream().map(tag -> entry.getKey() + "：" + tag.name())),
                customs.stream().map(tag -> "自定义：" + tag.name())
            )
            .reduce((left, right) -> left + "；" + right)
            .orElse("");
    }

    private static Map<String, List<TagValue>> freezeCategories(Map<String, List<TagValue>> source) {
        if (source == null || source.isEmpty()) return Map.of();
        Map<String, List<TagValue>> copy = new LinkedHashMap<>();
        source.forEach((category, values) -> copy.put(category, values == null ? List.of() : List.copyOf(values)));
        return Collections.unmodifiableMap(copy);
    }
}
