package com.photoref.app;

import jakarta.validation.constraints.NotBlank;
import java.util.*;

public record PhotoMetadataRequest(
    @NotBlank String title,
    @NotBlank String photographer,
    String yearText,
    String sourceUrl,
    String copyrightStatus,
    @NotBlank String description,
    Map<String, List<String>> manualTags,
    String analysisToken
) {}
