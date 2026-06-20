package com.photoref.search;

import com.photoref.metadata.TagSet;
import com.photoref.rerank.RankedPhoto;
import java.util.List;

public record SearchResult(TagSet queryTags, String summary, List<RankedPhoto> results) {}
