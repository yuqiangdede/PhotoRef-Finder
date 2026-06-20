package com.photoref.vector;

import com.photoref.metadata.TagSet;

public record ImageAnalysis(float[] vector, TagSet tags, String modelId) {}
