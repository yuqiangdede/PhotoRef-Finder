package com.photoref.app;

import com.photoref.tagging.ControlledTaxonomy;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/v1/taxonomy")
public class TaxonomyController {
    private final ControlledTaxonomy taxonomy;
    private final TaxonomyPromotionService promotions;

    public TaxonomyController(ControlledTaxonomy taxonomy, TaxonomyPromotionService promotions) {
        this.taxonomy = taxonomy;
        this.promotions = promotions;
    }

    @GetMapping
    public TaxonomyResponse get() {
        List<TaxonomyCategory> categories = taxonomy.categories().stream()
            .map(def -> new TaxonomyCategory(def.key(), def.label(), def.tags()))
            .toList();
        return new TaxonomyResponse(categories);
    }

    @PostMapping("/promotions")
    public ResponseEntity<TaxonomyPromotionResponse> promote(@Valid @RequestBody TaxonomyPromotionRequest request) {
        return ResponseEntity.ok(promotions.promote(request));
    }

    public record TaxonomyResponse(List<TaxonomyCategory> categories) {}
    public record TaxonomyCategory(String key, String label, List<String> tags) {}
}
