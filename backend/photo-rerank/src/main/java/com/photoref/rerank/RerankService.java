package com.photoref.rerank;

import com.photoref.metadata.*;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class RerankService {
    private static final Set<String> COMPOSITION_TAGS = Set.of("中心构图", "三分法", "对称", "非对称平衡", "引导线", "对角线", "框中框", "前景遮挡", "大面积留白", "镜面");
    private static final Set<String> SHOT_SCALE_TAGS = Set.of("远景", "全景", "中景", "近景", "特写", "局部细节");
    private static final Set<String> VIEWPOINT_TAGS = Set.of("平视", "俯拍", "高机位", "仰拍", "低机位", "贴地视角", "倾斜视角", "镜中视角");
    private static final Set<String> GEOMETRY_TAGS = Set.of("规则网格", "圆形", "曲线", "斜线", "水平线", "垂直线", "道路线条", "重复", "对称", "非对称平衡", "框中框");
    private static final Set<String> DEPTH_TAGS = Set.of("前景遮挡", "前中后景", "空间纵深", "立体层次", "透视", "景深浅", "景深深");
    private static final Set<String> SPATIAL_TAGS = Set.of("封闭空间", "开放空间", "纵深空间", "层次空间", "空旷环境", "狭窄空间", "前后层次", "室内", "室外", "地下车库", "停车场", "工业空间", "工地", "楼梯间", "天台", "废墟", "海边", "河湖", "山地", "校园", "家庭空间", "办公室", "建筑");
    private static final Set<String> NARRATIVE_TAGS = Set.of("现场感", "观察性", "故事感", "社会观察", "戏剧性", "纪实现场");
    private static final Set<String> MOTION_TAGS = Set.of("静止", "行走", "奔跑", "移动模糊", "瞬间", "抓拍", "流动");

    private static final Map<String, Double> TEXT_TAG_WEIGHTS = Map.ofEntries(
        Map.entry("scene", .12), Map.entry("subject", .12), Map.entry("lighting", .11), Map.entry("color", .08),
        Map.entry("composition", .11), Map.entry("mood", .10), Map.entry("style", .08), Map.entry("spatial", .08),
        Map.entry("theme", .08), Map.entry("activity", .07), Map.entry("element", .05)
    );
    private static final Map<String, Double> REFERENCE_TAG_WEIGHTS = Map.ofEntries(
        Map.entry("lighting", 1.50), Map.entry("composition", 1.45), Map.entry("spatial", 1.35), Map.entry("mood", 1.30),
        Map.entry("style", 1.25), Map.entry("shotScale", 1.20), Map.entry("viewpoint", 1.20), Map.entry("color", 1.05),
        Map.entry("geometry", 1.05), Map.entry("depth", 1.05), Map.entry("scene", 0.85), Map.entry("subject", 0.80),
        Map.entry("activity", 0.70), Map.entry("narrative", 0.70), Map.entry("element", 0.65), Map.entry("weatherTime", 0.65),
        Map.entry("motion", 0.65), Map.entry("theme", 0.60)
    );
    private static final Map<String, Double> REFERENCE_LANGUAGE_WEIGHTS = Map.ofEntries(
        Map.entry("lighting", 1.70), Map.entry("composition", 1.65), Map.entry("spatial", 1.55), Map.entry("mood", 1.45),
        Map.entry("style", 1.35), Map.entry("shotScale", 1.30), Map.entry("viewpoint", 1.30), Map.entry("color", 1.10),
        Map.entry("geometry", 1.10), Map.entry("depth", 1.10)
    );
    private static final Set<String> LANGUAGE = Set.of("lighting", "color", "composition", "style", "spatial", "viewpoint", "depth", "geometry");

    public RankedPhoto rank(PhotoRecord photo, TagSet query, Map<String, Double> vectorScores, boolean imageQuery) {
        if (imageQuery) {
            return rankForImageReference(photo, query, vectorScores, new SearchWeights(.60, .25, .15));
        }
        double vector = imageQuery
            ? vectorScores.getOrDefault("image", 0d)
            : .60 * vectorScores.getOrDefault("image", 0d) + .25 * vectorScores.getOrDefault("caption", 0d) + .15 * vectorScores.getOrDefault("tag_text", 0d);
        double tags = TEXT_TAG_WEIGHTS.entrySet().stream().mapToDouble(entry -> entry.getValue() * categoryScore(query, photo.tags(), entry.getKey())).sum();
        double language = LANGUAGE.stream().mapToDouble(category -> categoryScore(query, photo.tags(), category)).average().orElse(0);
        double score = imageQuery ? .60 * vector + .25 * tags + .15 * language : .55 * vector + .30 * tags + .15 * language;
        Map<String, Double> breakdown = new LinkedHashMap<>();
        breakdown.put("vector", round(vector)); breakdown.put("tags", round(tags)); breakdown.put("photographyLanguage", round(language));
        TEXT_TAG_WEIGHTS.keySet().forEach(category -> breakdown.put(category, round(categoryScore(query, photo.tags(), category))));
        return new RankedPhoto(photo, round(score), breakdown, matched(query, photo.tags()));
    }

    public RankedPhoto rankForImageReference(PhotoRecord photo, TagSet query, Map<String, Double> vectorScores, SearchWeights weights) {
        double vector = normalizedVectorScore(vectorScores);
        double tags = weightedCategoryScore(query, photo.tags(), REFERENCE_TAG_WEIGHTS);
        double language = weightedCategoryScore(query, photo.tags(), REFERENCE_LANGUAGE_WEIGHTS);
        double score = vector * weights.vectorWeight() + tags * weights.tagWeight() + language * weights.languageWeight();
        Map<String, Double> breakdown = new LinkedHashMap<>();
        breakdown.put("vector", round(vector));
        breakdown.put("tags", round(tags));
        breakdown.put("photographyLanguage", round(language));
        REFERENCE_TAG_WEIGHTS.keySet().forEach(category -> breakdown.put(category, round(categoryScore(query, photo.tags(), category))));
        return new RankedPhoto(photo, round(score), breakdown, matched(query, photo.tags()));
    }

    private double weightedCategoryScore(TagSet query, TagSet reference, Map<String, Double> weights) {
        double weighted = 0;
        double total = 0;
        for (Map.Entry<String, Double> entry : weights.entrySet()) {
            double categoryScore = categoryScore(query, reference, entry.getKey());
            if (hasValues(query, entry.getKey()) || hasValues(reference, entry.getKey()) || categoryScore > 0) {
                weighted += entry.getValue() * categoryScore;
                total += entry.getValue();
            }
        }
        return total == 0 ? 0 : Math.min(1, weighted / total);
    }

    private boolean hasValues(TagSet tags, String category) {
        return !resolveTags(tags, category).isEmpty();
    }

    private List<TagValue> resolveTags(TagSet tags, String category) {
        List<String> aliases = switch (category) {
            case "shotScale" -> List.of("shotScale", "composition");
            case "viewpoint" -> List.of("viewpoint", "composition");
            case "geometry" -> List.of("geometry", "composition");
            case "depth" -> List.of("depth", "composition");
            case "spatial" -> List.of("spatial", "scene");
            case "narrative" -> List.of("narrative", "theme", "activity");
            case "motion" -> List.of("motion", "activity");
            default -> List.of(category);
        };
        for (String alias : aliases) {
            List<TagValue> values = tags.categories().getOrDefault(alias, List.of());
            if (!values.isEmpty()) {
                List<TagValue> filtered = filterCategoryValues(category, values);
                return filtered.isEmpty() ? values : filtered;
            }
        }
        return List.of();
    }

    private List<TagValue> filterCategoryValues(String category, List<TagValue> values) {
        Set<String> allowed = switch (category) {
            case "composition" -> COMPOSITION_TAGS;
            case "shotScale" -> SHOT_SCALE_TAGS;
            case "viewpoint" -> VIEWPOINT_TAGS;
            case "geometry" -> GEOMETRY_TAGS;
            case "depth" -> DEPTH_TAGS;
            case "spatial" -> SPATIAL_TAGS;
            case "narrative" -> NARRATIVE_TAGS;
            case "motion" -> MOTION_TAGS;
            default -> Set.of();
        };
        if (allowed.isEmpty()) {
            return values;
        }
        return values.stream().filter(value -> allowed.contains(value.name())).toList();
    }

    private double categoryScore(TagSet query, TagSet reference, String category) {
        List<TagValue> left = resolveTags(query, category);
        List<TagValue> right = resolveTags(reference, category);
        if (left.isEmpty() || right.isEmpty()) return 0;
        double matched = left.stream().mapToDouble(q -> right.stream().filter(r -> r.name().equals(q.name()))
            .mapToDouble(r -> q.confidence() * r.confidence()).max().orElse(0)).sum();
        return Math.min(1, matched / Math.max(left.size(), right.size()));
    }

    private TagSet matched(TagSet query, TagSet reference) {
        Map<String, List<TagValue>> result = new LinkedHashMap<>();
        query.categories().keySet().forEach(category -> {
            Set<String> names = resolveTags(reference, category).stream().map(TagValue::name).collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
            List<TagValue> values = query.categories().getOrDefault(category, List.of()).stream().filter(tag -> names.contains(tag.name())).toList();
            if (!values.isEmpty()) result.put(category, values);
        });
        return new TagSet(result);
    }

    private double normalizedVectorScore(Map<String, Double> vectorScores) {
        return vectorScores.values().stream().mapToDouble(Double::doubleValue).max().orElse(0d);
    }

    private double round(double value) { return Math.round(Math.max(0, Math.min(1, value)) * 10000d) / 10000d; }
}
