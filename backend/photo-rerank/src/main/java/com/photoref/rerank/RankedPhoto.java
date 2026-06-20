package com.photoref.rerank;

import com.photoref.metadata.*;
import java.util.Map;

public record RankedPhoto(PhotoRecord photo, double score, Map<String, Double> scores, TagSet matchedTags) {}
