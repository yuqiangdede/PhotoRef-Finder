package com.photoref.vector;

import java.util.Map;

public record IndexCandidate(String id, Map<String, Double> scores) {}
