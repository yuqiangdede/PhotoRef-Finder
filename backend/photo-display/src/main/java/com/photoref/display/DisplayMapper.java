package com.photoref.display;

import com.photoref.metadata.*;
import com.photoref.rerank.RankedPhoto;
import com.photoref.search.SearchResult;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class DisplayMapper {
    public SearchResponse map(SearchResult result) {
        return new SearchResponse(
            new SearchResponse.QueryAnalysis(result.summary(), names(result.queryTags())),
            result.results().stream().map(this::item).toList()
        );
    }

    private SearchResponse.ResultItem item(RankedPhoto ranked) {
        PhotoRecord photo = ranked.photo();
        List<String> matched = ranked.matchedTags().categories().values().stream().flatMap(Collection::stream).map(TagValue::name).toList();
        String reason = matched.isEmpty() ? "向量语义与参考作品接近" : "匹配标签：" + String.join("、", matched);
        List<String> borrow = buildBorrowPoints(photo.tags());
        return new SearchResponse.ResultItem(photo.id(), photo.title(), photo.photographer(), photo.yearText(), photo.sourceUrl(),
            photo.copyrightStatus(), mediaUrl(photo.storagePath()), ranked.score(), ranked.scores(), reason,
            borrow, names(photo.tags()), names(ranked.matchedTags()));
    }

    /** Build the public /media/ URL for a stored image path. Shared with the manage-page list endpoint. */
    public static String mediaUrl(String storagePath) {
        return "/media/" + mediaPath(storagePath);
    }

    /** Preserve the stored relative path under /media/ while rejecting absolute or traversal paths. */
    public static String mediaPath(String value) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException("图片路径不能为空");
        String normalized = value.replace('\\', '/');
        if (normalized.startsWith("/") || normalized.startsWith("//") || normalized.matches("^[A-Za-z]:/.*")) {
            throw new IllegalArgumentException("非法图片路径");
        }
        java.nio.file.Path path = java.nio.file.Path.of(normalized);
        if (path.isAbsolute()) throw new IllegalArgumentException("非法图片路径");
        for (java.nio.file.Path segment : path) {
            if (segment.toString().equals("..")) throw new IllegalArgumentException("非法图片路径");
        }
        return path.normalize().toString().replace('\\', '/');
    }

    private List<String> buildBorrowPoints(TagSet tags) {
        List<String> points = new ArrayList<>();
        if (!tags.names("composition").isEmpty()) points.add("构图可参考：" + String.join("、", tags.names("composition")));
        if (!tags.names("lighting").isEmpty()) points.add("光线可参考：" + String.join("、", tags.names("lighting")));
        if (!tags.names("mood").isEmpty()) points.add("情绪控制：" + String.join("、", tags.names("mood")));
        return points.isEmpty() ? List.of("观察主体与环境的比例关系") : points;
    }

    private Map<String, List<String>> names(TagSet tags) {
        Map<String, List<String>> result = new LinkedHashMap<>();
        tags.categories().forEach((category, values) ->
            result.put(category, values.stream().map(TagValue::name).toList()));
        return result;
    }
}
