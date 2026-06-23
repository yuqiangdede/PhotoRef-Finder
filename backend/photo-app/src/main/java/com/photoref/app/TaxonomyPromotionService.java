package com.photoref.app;

import com.photoref.metadata.*;
import com.photoref.tagging.ControlledTaxonomy;
import com.photoref.vector.InferenceUnavailableException;
import com.photoref.vector.VectorIndexClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.yaml.snakeyaml.DumperOptions;
import org.yaml.snakeyaml.Yaml;

import java.io.IOException;
import java.io.Writer;
import java.nio.file.*;
import java.util.*;

@Service
public class TaxonomyPromotionService {
    private static final Logger log = LoggerFactory.getLogger(TaxonomyPromotionService.class);

    private final ControlledTaxonomy taxonomy;
    private final VectorIndexClient vectors;
    private final PhotoRepository repository;

    @Autowired
    public TaxonomyPromotionService(ControlledTaxonomy taxonomy, VectorIndexClient vectors, PhotoRepository repository) {
        this.taxonomy = taxonomy;
        this.vectors = vectors;
        this.repository = repository;
    }

    TaxonomyPromotionService(ControlledTaxonomy taxonomy, VectorIndexClient vectors) {
        this(taxonomy, vectors, null);
    }

    public synchronized TaxonomyPromotionResponse promote(TaxonomyPromotionRequest request) {
        String categoryKey = clean(request.categoryKey(), "标签分类不能为空");
        String label = clean(request.label(), "标签不能为空");

        List<ControlledTaxonomy.CategoryDef> categories = taxonomy.snapshotDefinitions();
        ControlledTaxonomy.CategoryDef category = categories.stream()
            .filter(def -> def.key().equals(categoryKey))
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("未知标签分类: " + categoryKey));

        ExistingLabel existing = findExistingLabel(categories, category, label);
        if (existing != null) {
            String migrationMessage = migrateSourcePhoto(request.sourcePhotoId(), existing.categoryKey(), existing.label());
            log.info("Taxonomy promotion skipped categoryKey={} label={} existingCategoryKey={} existingLabel={} sourcePhotoId={} reason=already_exists",
                categoryKey, label, existing.categoryKey(), existing.label(), Objects.toString(request.sourcePhotoId(), ""));
            return new TaxonomyPromotionResponse(existing.categoryKey(), existing.label(), "already_exists", true, true, migrationMessage);
        }

        List<ControlledTaxonomy.CategoryDef> updated = categories.stream()
            .map(def -> def.key().equals(categoryKey)
                ? new ControlledTaxonomy.CategoryDef(def.key(), def.label(), appendTag(def.tags(), label))
                : def)
            .toList();

        Path taxonomyPath = taxonomy.resolvedTaxonomyPath();
        writeYamlAtomically(taxonomyPath, updated);
        taxonomy.reload();

        boolean reloadedInference = true;
        String inferenceMessage = null;
        try {
            vectors.reloadTaxonomy();
        } catch (InferenceUnavailableException e) {
            reloadedInference = false;
            inferenceMessage = e.getMessage();
            log.warn("Taxonomy promotion reloaded backend but inference reload failed categoryKey={} label={} sourcePhotoId={} message={}",
                categoryKey, label, Objects.toString(request.sourcePhotoId(), ""), e.getMessage());
        }

        String migrationMessage = migrateSourcePhoto(request.sourcePhotoId(), categoryKey, label);
        inferenceMessage = joinMessages(inferenceMessage, migrationMessage);

        log.info("Taxonomy promoted categoryKey={} label={} sourcePhotoId={} reloadedInference={}",
            categoryKey, label, Objects.toString(request.sourcePhotoId(), ""), reloadedInference);
        return new TaxonomyPromotionResponse(categoryKey, label, "added", true, reloadedInference, inferenceMessage);
    }

    private String migrateSourcePhoto(String sourcePhotoId, String categoryKey, String label) {
        String photoId = sourcePhotoId == null ? "" : sourcePhotoId.trim();
        if (photoId.isEmpty() || repository == null) return null;
        try {
            PhotoRecord photo = repository.find(photoId).orElse(null);
            if (photo == null || photo.status() != PhotoStatus.ACTIVE) return null;
            TagSet current = photo.tags();
            Map<String, List<TagValue>> categories = new LinkedHashMap<>(current.categories());
            LinkedHashMap<String, TagValue> target = new LinkedHashMap<>();
            categories.getOrDefault(categoryKey, List.of()).forEach(value -> target.put(value.name(), value));
            target.putIfAbsent(label, new TagValue(label, 1.0, "promoted"));
            categories.put(categoryKey, List.copyOf(target.values()));
            List<TagValue> customs = current.customs().stream()
                .filter(value -> !value.name().trim().equalsIgnoreCase(label))
                .toList();
            TagSet migrated = new TagSet(categories, customs);
            float[] tagText = vectors.encodeText(migrated.searchableText().isBlank() ? photo.title() : migrated.searchableText());
            String modelId = repository.embeddingModelId(photoId, EmbeddingKind.TAG_TEXT);
            Map<EmbeddingKind, float[]> embeddings = new EnumMap<>(repository.embeddings(photoId));
            embeddings.put(EmbeddingKind.TAG_TEXT, tagText);
            repository.updateTags(photoId, migrated, tagText, modelId);
            vectors.upsert(photoId, photo.vectorId(), embeddings);
            return null;
        } catch (RuntimeException e) {
            log.warn("Taxonomy promotion migrated taxonomy but source photo migration failed categoryKey={} label={} sourcePhotoId={} message={}",
                categoryKey, label, photoId, e.getMessage());
            return "当前照片标签迁移失败，请刷新后手动保存标签: " + e.getMessage();
        }
    }

    private String joinMessages(String left, String right) {
        if (left == null || left.isBlank()) return right;
        if (right == null || right.isBlank()) return left;
        return left + "；" + right;
    }

    private ExistingLabel findExistingLabel(List<ControlledTaxonomy.CategoryDef> categories,
                                            ControlledTaxonomy.CategoryDef requestedCategory,
                                            String label) {
        return categories.stream()
            .flatMap(category -> category.tags().stream()
                .filter(tag -> sameLabel(tag, label))
                .map(tag -> new ExistingLabel(category.key(), tag)))
            .filter(existing -> existing.categoryKey().equals(requestedCategory.key()) && existing.label().equals(label))
            .findFirst()
            .or(() -> categories.stream()
                .flatMap(category -> category.tags().stream()
                    .filter(tag -> sameLabel(tag, label))
                    .map(tag -> new ExistingLabel(category.key(), tag)))
                .findFirst())
            .orElse(null);
    }

    private boolean sameLabel(String left, String right) {
        return left != null && right != null && left.trim().equalsIgnoreCase(right.trim());
    }

    private List<String> appendTag(List<String> tags, String label) {
        List<String> next = new ArrayList<>(tags);
        next.add(label);
        return List.copyOf(next);
    }

    private String clean(String value, String errorMessage) {
        String clean = value == null ? "" : value.trim();
        if (clean.isEmpty()) throw new IllegalArgumentException(errorMessage);
        return clean;
    }

    private record ExistingLabel(String categoryKey, String label) {}

    private void writeYamlAtomically(Path target, List<ControlledTaxonomy.CategoryDef> categories) {
        Map<String, Object> root = new LinkedHashMap<>();
        List<Map<String, Object>> payload = new ArrayList<>();
        for (ControlledTaxonomy.CategoryDef category : categories) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("key", category.key());
            item.put("label", category.label());
            item.put("tags", category.tags());
            payload.add(item);
        }
        root.put("categories", payload);

        DumperOptions options = new DumperOptions();
        options.setDefaultFlowStyle(DumperOptions.FlowStyle.BLOCK);
        options.setPrettyFlow(true);
        options.setAllowUnicode(true);
        Yaml yaml = new Yaml(options);

        Path parent = target.getParent();
        if (parent == null) throw new IllegalStateException("taxonomy 路径无效: " + target);

        try {
            Files.createDirectories(parent);
            Path temp = Files.createTempFile(parent, "taxonomy-", ".yml.tmp");
            try (Writer writer = Files.newBufferedWriter(temp, java.nio.charset.StandardCharsets.UTF_8)) {
                writer.write("# 三服务共享的摄影标签受控词表 V2\n");
                writer.write("# 运行时可由 backend / inference-service reload；前端刷新页面即可看到更新。\n");
                yaml.dump(root, writer);
            }
            try {
                Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            throw new IllegalStateException("写入共享 taxonomy 失败: " + target, e);
        }
    }
}
