package com.photoref.tagging;

import com.photoref.metadata.TagSet;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class TaggingServiceTest {
    private final TaggingService service = new TaggingService(new ControlledTaxonomy(List.of(
        new ControlledTaxonomy.CategoryDef("scene", "场景", List.of("街道", "室内", "地下车库", "海边")),
        new ControlledTaxonomy.CategoryDef("subject", "主体", List.of("单人", "多人")),
        new ControlledTaxonomy.CategoryDef("lighting", "光线", List.of("逆光", "低照度", "硬光")),
        new ControlledTaxonomy.CategoryDef("color", "色彩", List.of("黑白", "低饱和", "暖色")),
        new ControlledTaxonomy.CategoryDef("mood", "情绪", List.of("孤独", "压迫", "冷酷", "平静"))
    )));

    @Test
    void extractsFineGrainedChineseTagsAndSynonyms() {
        var tags = service.analyzeText("昏暗的地下车场，一个人站在远处，冷酷、压迫、低饱和");
        assertThat(tags.names("scene")).contains("地下车库");
        assertThat(tags.names("subject")).contains("单人");
        assertThat(tags.names("lighting")).contains("低照度");
        assertThat(tags.names("mood")).contains("冷酷", "压迫");
        assertThat(tags.names("color")).contains("低饱和");
    }

    @Test
    void mergeKeepsCustomLabelsPhotoScoped() {
        var merged = service.merge(TagSet.empty(), Map.of(), List.of("地铁站台"));
        var analyzed = service.analyzeText("地铁站台");

        assertThat(merged.customNames()).containsExactly("地铁站台");
        assertThat(merged.searchableText()).contains("自定义：地铁站台");
        assertThat(analyzed.names("scene")).isEmpty();
    }
}
