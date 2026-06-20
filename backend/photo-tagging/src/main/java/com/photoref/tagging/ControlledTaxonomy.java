package com.photoref.tagging;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.stream.Collectors;

@Component
public class ControlledTaxonomy implements InitializingBean {
    private final String taxonomyPath;
    private List<CategoryDef> definitions = List.of();

    @Autowired
    public ControlledTaxonomy(@Value("${photo.taxonomy-path:../config/taxonomy.yml}") String taxonomyPath) {
        this.taxonomyPath = taxonomyPath;
    }

    ControlledTaxonomy(List<CategoryDef> definitions) {
        this.taxonomyPath = null;
        this.definitions = List.copyOf(definitions);
    }

    public record CategoryDef(String key, String label, List<String> tags) {}

    @Override
    public void afterPropertiesSet() {
        Path path = Path.of(taxonomyPath);
        if (!Files.exists(path)) {
            throw new IllegalStateException("标签词表文件不存在: " + path.toAbsolutePath()
                + "。请确认 config/taxonomy.yml 已创建或通过 PHOTO_TAXONOMY_PATH 环境变量指定路径。");
        }
        try (InputStream in = Files.newInputStream(path)) {
            Yaml yaml = new Yaml();
            Map<String, Object> root = yaml.load(in);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> cats = (List<Map<String, Object>>) root.get("categories");
            definitions = cats.stream().map(c -> new CategoryDef(
                (String) c.get("key"),
                (String) c.get("label"),
                ((List<String>) c.get("tags")).stream().toList()
            )).toList();
        } catch (IOException e) {
            throw new IllegalStateException("无法加载标签词表: " + taxonomyPath, e);
        }
    }

    public Map<String, List<String>> labels() {
        return definitions.stream().collect(Collectors.toMap(CategoryDef::key, CategoryDef::tags));
    }

    public List<CategoryDef> categories() { return definitions; }
}
