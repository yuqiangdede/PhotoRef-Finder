package com.photoref.app;

import com.photoref.tagging.ControlledTaxonomy;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/v1/taxonomy")
public class TaxonomyController {
    private final ControlledTaxonomy taxonomy;

    public TaxonomyController(ControlledTaxonomy taxonomy) { this.taxonomy = taxonomy; }

    @GetMapping
    public TaxonomyResponse get() {
        List<TaxonomyCategory> categories = taxonomy.categories().stream()
            .map(def -> new TaxonomyCategory(def.key(), def.label(), def.tags()))
            .toList();
        return new TaxonomyResponse(categories);
    }

    public record TaxonomyResponse(List<TaxonomyCategory> categories) {}
    public record TaxonomyCategory(String key, String label, List<String> tags) {}
}
