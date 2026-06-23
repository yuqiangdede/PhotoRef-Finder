package com.photoref.search;

import com.photoref.rerank.SearchWeights;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.util.Locale;

@Component
@ConfigurationProperties(prefix = "photo.search.image")
public class PhotoSearchProperties {
    private String defaultMode = "reference";
    private final Recall recall = new Recall();
    private final Modes modes = new Modes();

    public String getDefaultMode() {
        return defaultMode;
    }

    public void setDefaultMode(String defaultMode) {
        this.defaultMode = defaultMode;
    }

    public Recall getRecall() {
        return recall;
    }

    public Modes getModes() {
        return modes;
    }

    public String normalizeMode(String requestedMode) {
        String value = requestedMode == null ? "" : requestedMode.trim().toLowerCase(Locale.ROOT);
        String fallback = "visual".equalsIgnoreCase(defaultMode) ? "visual" : "reference";
        if (value.isBlank()) {
            return fallback;
        }
        return switch (value) {
            case "visual" -> "visual";
            case "reference" -> "reference";
            default -> fallback;
        };
    }

    public SearchWeights weightsFor(String requestedMode) {
        String mode = normalizeMode(requestedMode);
        ModeWeights weights = "visual".equals(mode) ? modes.getVisual() : modes.getReference();
        return new SearchWeights(weights.getVectorWeight(), weights.getTagWeight(), weights.getLanguageWeight());
    }

    public static class Recall {
        private int imageTopK = 300;
        private int tagTextTopK = 300;
        private int captionTopK = 200;

        public int getImageTopK() {
            return imageTopK;
        }

        public void setImageTopK(int imageTopK) {
            this.imageTopK = imageTopK;
        }

        public int getTagTextTopK() {
            return tagTextTopK;
        }

        public void setTagTextTopK(int tagTextTopK) {
            this.tagTextTopK = tagTextTopK;
        }

        public int getCaptionTopK() {
            return captionTopK;
        }

        public void setCaptionTopK(int captionTopK) {
            this.captionTopK = captionTopK;
        }
    }

    public static class Modes {
        private ModeWeights reference = new ModeWeights(0.35, 0.45, 0.20);
        private ModeWeights visual = new ModeWeights(0.60, 0.25, 0.15);

        public ModeWeights getReference() {
            return reference;
        }

        public void setReference(ModeWeights reference) {
            this.reference = reference;
        }

        public ModeWeights getVisual() {
            return visual;
        }

        public void setVisual(ModeWeights visual) {
            this.visual = visual;
        }
    }

    public static class ModeWeights {
        private double vectorWeight;
        private double tagWeight;
        private double languageWeight;

        public ModeWeights() {
        }

        public ModeWeights(double vectorWeight, double tagWeight, double languageWeight) {
            this.vectorWeight = vectorWeight;
            this.tagWeight = tagWeight;
            this.languageWeight = languageWeight;
        }

        public double getVectorWeight() {
            return vectorWeight;
        }

        public void setVectorWeight(double vectorWeight) {
            this.vectorWeight = vectorWeight;
        }

        public double getTagWeight() {
            return tagWeight;
        }

        public void setTagWeight(double tagWeight) {
            this.tagWeight = tagWeight;
        }

        public double getLanguageWeight() {
            return languageWeight;
        }

        public void setLanguageWeight(double languageWeight) {
            this.languageWeight = languageWeight;
        }
    }
}
