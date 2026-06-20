package com.photoref.storage;

import java.nio.file.Path;

public record StagedImage(Path temporaryPath, String sha256, String extension) {}
