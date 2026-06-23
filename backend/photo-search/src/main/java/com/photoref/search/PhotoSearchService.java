package com.photoref.search;

import com.photoref.metadata.PhotoRecord;
import com.photoref.metadata.PhotoRepository;
import com.photoref.metadata.TagSet;
import com.photoref.rerank.RankedPhoto;
import com.photoref.rerank.RerankService;
import com.photoref.rerank.SearchWeights;
import com.photoref.tagging.ControlledTaxonomy;
import com.photoref.tagging.TaggingService;
import com.photoref.vector.IndexCandidate;
import com.photoref.vector.ImageAnalysis;
import com.photoref.vector.InferenceUnavailableException;
import com.photoref.vector.VectorIndexClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.nio.file.Path;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class PhotoSearchService {
    private static final Logger log = LoggerFactory.getLogger(PhotoSearchService.class);
    private static final List<String> TAG_TEXT_PRIORITY = List.of(
        "lighting", "composition", "spatial", "mood", "style", "shotScale", "viewpoint",
        "color", "geometry", "depth", "scene", "subject", "activity", "narrative",
        "element", "weatherTime", "motion", "theme"
    );
    private static final Set<String> SHOT_SCALE_TAGS = Set.of("远景", "全景", "中景", "近景", "特写", "局部细节");
    private static final Set<String> VIEWPOINT_TAGS = Set.of("平视", "俯拍", "高机位", "仰拍", "低机位", "贴地视角", "倾斜视角", "镜中视角");
    private static final Set<String> COMPOSITION_TAGS = Set.of("中心构图", "三分法", "对称", "非对称平衡", "引导线", "对角线", "框中框", "前景遮挡", "大面积留白", "镜面");
    private static final Set<String> GEOMETRY_TAGS = Set.of("规则网格", "圆形", "曲线", "斜线", "水平线", "垂直线", "道路线条", "重复", "对称", "非对称平衡", "框中框");
    private static final Set<String> DEPTH_TAGS = Set.of("前景遮挡", "前中后景", "空间纵深", "立体层次", "透视", "景深浅", "景深深");
    private static final Set<String> SPATIAL_TAGS = Set.of("封闭空间", "开放空间", "纵深空间", "层次空间", "空旷环境", "狭窄空间", "前后层次", "室内", "室外", "地下车库", "停车场", "工业空间", "工地", "楼梯间", "天台", "废墟", "海边", "河湖", "山地", "校园", "家庭空间", "办公室", "建筑");
    private static final Set<String> NARRATIVE_TAGS = Set.of("现场感", "观察性", "故事感", "社会观察", "戏剧性", "纪实现场");
    private static final Set<String> MOTION_TAGS = Set.of("静止", "行走", "奔跑", "移动模糊", "瞬间", "抓拍", "流动");
    private static final Map<String, String> CATEGORY_LABELS = Map.ofEntries(
        Map.entry("lighting", "光线"),
        Map.entry("composition", "构图"),
        Map.entry("spatial", "空间"),
        Map.entry("mood", "情绪"),
        Map.entry("style", "风格"),
        Map.entry("shotScale", "景别"),
        Map.entry("viewpoint", "视角"),
        Map.entry("color", "色彩"),
        Map.entry("geometry", "几何"),
        Map.entry("depth", "层次"),
        Map.entry("scene", "场景"),
        Map.entry("subject", "主体"),
        Map.entry("activity", "行为"),
        Map.entry("narrative", "叙事"),
        Map.entry("element", "元素"),
        Map.entry("weatherTime", "时间天气"),
        Map.entry("motion", "动态"),
        Map.entry("theme", "题材")
    );

    private final PhotoRepository repository;
    private final TaggingService tagging;
    private final VectorIndexClient vectors;
    private final RerankService rerank;
    private final ControlledTaxonomy taxonomy;
    private final PhotoSearchProperties properties;

    public PhotoSearchService(
        PhotoRepository repository,
        TaggingService tagging,
        VectorIndexClient vectors,
        RerankService rerank,
        ControlledTaxonomy taxonomy,
        PhotoSearchProperties properties
    ) {
        this.repository = repository;
        this.tagging = tagging;
        this.vectors = vectors;
        this.rerank = rerank;
        this.taxonomy = taxonomy;
        this.properties = properties;
    }

    public SearchResult searchText(String text, int limit) {
        TagSet tags = tagging.analyzeText(text);
        float[] vector = vectors.encodeText(text);
        List<IndexCandidate> candidates = vectors.search(vector, List.of("image", "caption", "tag_text"), 200);
        return assemble(tags, "已从文字中识别摄影语言并完成混合检索", candidates, limit, false);
    }

    public SearchResult searchImage(Path image, int limit, String modeValue) {
        String mode = properties.normalizeMode(modeValue);
        SearchWeights weights = properties.weightsFor(mode);
        ImageAnalysis analysis = vectors.analyzeImage(image);
        String tagText = buildTagSearchText(analysis.tags());
        float[] tagTextVector = null;
        boolean tagTextVectorUsed = false;
        if (!tagText.isBlank()) {
            try {
                tagTextVector = vectors.encodeText(tagText);
                tagTextVectorUsed = true;
            } catch (InferenceUnavailableException e) {
                log.warn("图片检索标签文本向量化失败，回退为纯图片向量召回 mode={} reason={}", mode, e.getMessage());
            }
        }

        List<IndexCandidate> imageCandidates = vectors.search(analysis.vector(), List.of("image"), properties.getRecall().getImageTopK());
        List<IndexCandidate> tagCandidates = tagTextVector == null
            ? List.of()
            : safeSearch(tagTextVector, List.of("tag_text"), properties.getRecall().getTagTextTopK(), "tag_text", mode);
        List<IndexCandidate> captionCandidates = tagTextVector == null
            ? List.of()
            : safeSearch(tagTextVector, List.of("caption"), properties.getRecall().getCaptionTopK(), "caption", mode);

        Map<String, Map<String, Double>> merged = mergeByPhotoId(imageCandidates, tagCandidates, captionCandidates);
        List<RankedPhoto> ranked = rankMerged(analysis.tags(), merged, weights, limit);

        log.info(
            "图片检索完成 mode={} vectorWeight={} tagWeight={} languageWeight={} imageCandidates={} tagTextCandidates={} captionCandidates={} mergedCandidates={} tagTextVectorUsed={}",
            mode, weights.vectorWeight(), weights.tagWeight(), weights.languageWeight(),
            imageCandidates.size(), tagCandidates.size(), captionCandidates.size(), merged.size(), tagTextVectorUsed
        );

        String summary = "reference".equals(mode)
            ? buildReferenceSummary(tagTextVectorUsed, tagCandidates.size(), captionCandidates.size())
            : buildVisualSummary(tagTextVectorUsed, tagCandidates.size(), captionCandidates.size());
        return new SearchResult(analysis.tags(), summary, ranked);
    }

    private SearchResult assemble(TagSet tags, String summary, List<IndexCandidate> candidates, int limit, boolean imageQuery) {
        Map<String, IndexCandidate> byId = candidates.stream().collect(Collectors.toMap(IndexCandidate::id, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        List<RankedPhoto> ranked = repository.findActive(byId.keySet()).stream()
            .map(photo -> rerank.rank(photo, tags, byId.get(photo.id()).scores(), imageQuery))
            .sorted(Comparator.comparingDouble(RankedPhoto::score).reversed())
            .limit(clampLimit(limit))
            .toList();
        return new SearchResult(tags, summary, ranked);
    }

    private List<RankedPhoto> rankMerged(TagSet tags, Map<String, Map<String, Double>> candidates, SearchWeights weights, int limit) {
        if (candidates.isEmpty()) {
            return List.of();
        }
        return repository.findActive(candidates.keySet()).stream()
            .map(photo -> rerank.rankForImageReference(photo, tags, candidates.getOrDefault(photo.id(), Map.of()), weights))
            .sorted(Comparator.comparingDouble(RankedPhoto::score).reversed())
            .limit(clampLimit(limit))
            .toList();
    }

    private List<IndexCandidate> safeSearch(float[] vector, List<String> kinds, int topK, String label, String mode) {
        try {
            return vectors.search(vector, kinds, topK);
        } catch (RuntimeException e) {
            log.warn("图片检索召回失败，已跳过 kind={} mode={} reason={}", label, mode, e.getMessage());
            return List.of();
        }
    }

    private Map<String, Map<String, Double>> mergeByPhotoId(List<IndexCandidate>... candidateLists) {
        Map<String, Map<String, Double>> merged = new LinkedHashMap<>();
        for (List<IndexCandidate> candidates : candidateLists) {
            for (IndexCandidate candidate : candidates) {
                Map<String, Double> scores = merged.computeIfAbsent(candidate.id(), key -> new LinkedHashMap<>());
                candidate.scores().forEach((kind, score) -> scores.merge(kind, score, Math::max));
            }
        }
        return merged;
    }

    private String buildReferenceSummary(boolean tagTextVectorUsed, int tagCandidates, int captionCandidates) {
        StringBuilder summary = new StringBuilder("已按摄影参考模式完成图片向量 + 标签文本向量双路召回");
        if (!tagTextVectorUsed) {
            summary.append("，标签文本向量不可用时已回退为图片向量召回");
        } else if (tagCandidates + captionCandidates > 0) {
            summary.append("，并融合摄影语言文本候选");
        }
        return summary.toString();
    }

    private String buildVisualSummary(boolean tagTextVectorUsed, int tagCandidates, int captionCandidates) {
        StringBuilder summary = new StringBuilder("已按视觉相似模式完成图片向量 + 标签文本向量召回");
        if (!tagTextVectorUsed) {
            summary.append("，标签文本向量不可用时已回退为图片向量召回");
        } else if (tagCandidates + captionCandidates > 0) {
            summary.append("，并融合文本候选");
        }
        return summary.toString();
    }

    private int clampLimit(int limit) {
        return Math.max(1, Math.min(20, limit));
    }

    public String buildTagSearchText(TagSet tags) {
        if (tags == null || (tags.categories().isEmpty() && tags.customs().isEmpty())) {
            return "";
        }
        List<String> lines = new ArrayList<>();
        lines.add("摄影参考检索：");
        for (String category : TAG_TEXT_PRIORITY) {
            List<String> values = categoryValues(tags, category);
            if (!values.isEmpty()) {
                lines.add(categoryLabel(category) + "：" + String.join("、", values));
            }
        }
        if (!tags.customs().isEmpty()) {
            List<String> customs = tags.customs().stream().map(tag -> tag.name().trim()).filter(tag -> !tag.isBlank()).toList();
            if (!customs.isEmpty()) {
                lines.add("自定义：" + String.join("、", customs));
            }
        }
        return lines.size() == 1 ? "" : String.join("\n", lines);
    }

    private List<String> categoryValues(TagSet tags, String category) {
        for (String alias : categoryAliases(category)) {
            List<String> names = tags.names(alias);
            if (!names.isEmpty()) {
                List<String> filtered = filterCategoryValues(category, names);
                return filtered.isEmpty() ? names : filtered;
            }
        }
        return List.of();
    }

    private List<String> filterCategoryValues(String category, List<String> names) {
        return switch (category) {
            case "composition" -> names.stream().filter(COMPOSITION_TAGS::contains).toList();
            case "shotScale" -> names.stream().filter(SHOT_SCALE_TAGS::contains).toList();
            case "viewpoint" -> names.stream().filter(VIEWPOINT_TAGS::contains).toList();
            case "geometry" -> names.stream().filter(GEOMETRY_TAGS::contains).toList();
            case "depth" -> names.stream().filter(DEPTH_TAGS::contains).toList();
            case "spatial" -> names.stream().filter(SPATIAL_TAGS::contains).toList();
            case "narrative" -> names.stream().filter(NARRATIVE_TAGS::contains).toList();
            case "motion" -> names.stream().filter(MOTION_TAGS::contains).toList();
            default -> names;
        };
    }

    private List<String> categoryAliases(String category) {
        return switch (category) {
            case "shotScale" -> List.of("shotScale", "composition");
            case "viewpoint" -> List.of("viewpoint", "composition");
            case "geometry" -> List.of("geometry", "composition");
            case "depth" -> List.of("depth", "composition");
            case "spatial" -> List.of("spatial", "scene");
            case "narrative" -> List.of("narrative", "theme", "activity");
            case "motion" -> List.of("motion", "activity");
            default -> List.of(category);
        };
    }

    private String categoryLabel(String category) {
        return taxonomy.categories().stream()
            .filter(def -> def.key().equals(category))
            .map(ControlledTaxonomy.CategoryDef::label)
            .findFirst()
            .orElse(CATEGORY_LABELS.getOrDefault(category, category));
    }
}
