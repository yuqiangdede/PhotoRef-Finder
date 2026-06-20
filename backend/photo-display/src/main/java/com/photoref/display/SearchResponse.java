package com.photoref.display;

import java.util.List;
import java.util.Map;

public record SearchResponse(QueryAnalysis queryAnalysis, List<ResultItem> results) {
    public record QueryAnalysis(String summary, Map<String, List<String>> tags) {}
    public record ResultItem(
        String id, String title, String photographer, String yearText, String sourceUrl,
        String copyrightStatus, String imageUrl, double score, Map<String, Double> scores,
        String reason, List<String> borrowPoints, Map<String, List<String>> tags, Map<String, List<String>> matchedTags
    ) {}
}
