package com.photoref.app;

import java.util.List;

public record DuplicatePhotoGroup(String kind, PhotoListItem keeper, List<DuplicatePhotoEntry> duplicates, Double similarity) {}
