package com.photoref.app;

import com.photoref.display.DisplayMapper;
import com.photoref.metadata.*;
import com.photoref.storage.*;
import com.photoref.tagging.TaggingService;
import com.photoref.vector.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

import java.nio.file.Path;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class PhotoCommandService {
    private static final Logger log = LoggerFactory.getLogger(PhotoCommandService.class);
    private final PhotoStorageService storage;
    private final DebugJsonStore debugJson;
    private final PhotoRepository repository;
    private final TaggingService tagging;
    private final VectorIndexClient vectors;
    private final PhotoDuplicateScanner duplicateScanner;
    private final int retentionDays;
    private final double duplicateSimilarityThreshold;
    private final Duration analysisTokenTtl;
    /** Single-use cache of CLIP image analyses, keyed by token returned from /analyze. Lets /photos skip a second CLIP run. */
    private final Map<String, CachedImageAnalysis> stagingCache = new ConcurrentHashMap<>();

    public PhotoCommandService(PhotoStorageService storage, DebugJsonStore debugJson, PhotoRepository repository,
                               TaggingService tagging, VectorIndexClient vectors,
                               @Value("${photo.duplicate-similarity-threshold:0.96}") double duplicateSimilarityThreshold,
                               @Value("${photo.delete-retention-days:30}") int retentionDays,
                               @Value("${photo.analysis-token-ttl-minutes:120}") long analysisTokenTtlMinutes) {
        this.storage = storage; this.debugJson = debugJson; this.repository = repository;
        this.tagging = tagging; this.vectors = vectors; this.duplicateScanner = new PhotoDuplicateScanner();
        this.duplicateSimilarityThreshold = duplicateSimilarityThreshold; this.retentionDays = retentionDays;
        this.analysisTokenTtl = Duration.ofMinutes(analysisTokenTtlMinutes);
    }

    /** List all ACTIVE photos for the manage page. */
    public List<PhotoListItem> listActive() {
        return repository.findByStatus(PhotoStatus.ACTIVE).stream()
            .map(this::toListItem).toList();
    }

    private PhotoListItem toListItem(PhotoRecord photo) {
        return new PhotoListItem(photo.id(), photo.title(), photo.photographer(), photo.yearText(), photo.sourceUrl(),
            photo.copyrightStatus(), DisplayMapper.mediaUrl(photo.storagePath()), photo.createdAt(), toPayload(photo.tags()), photo.tagConfirmationStatus());
    }

    /** Analyze an uploaded image without persisting it. Returns auto-detected tags + a single-use token for the add flow. */
    public AnalyzeResponse analyze(MultipartFile image) {
        log.info("Photo analysis started requestId={} fileName={} contentType={} size={}", requestId(), image.getOriginalFilename(), image.getContentType(), image.getSize());
        StagedImage staged = storage.stage(image);
        try {
            ImageAnalysis analysis = vectors.analyzeImage(staged.temporaryPath());
            String token = UUID.randomUUID().toString();
            stagingCache.put(token, new CachedImageAnalysis(analysis, Instant.now().plus(analysisTokenTtl)));
            log.info("Photo analysis completed requestId={} sha256={} token={} modelId={}", requestId(), staged.sha256(), maskToken(token), analysis.modelId());
            return new AnalyzeResponse(flattenTagNames(analysis.tags()), analysis.modelId(), token);
        } catch (RuntimeException e) {
            log.error("Photo analysis failed requestId={} fileName={} exception={}", requestId(), image.getOriginalFilename(), e.toString(), e);
            throw e;
        } finally {
            storage.discard(staged);
        }
    }

    public PhotoRecord add(MultipartFile image, PhotoMetadataRequest metadata) {
        log.info("Photo save started requestId={} fileName={} contentType={} size={} sourceUrl={} analysisToken={}",
            requestId(), image.getOriginalFilename(), image.getContentType(), image.getSize(), metadata.sourceUrl(), maskToken(metadata.analysisToken()));
        StagedImage staged = storage.stage(image);
        boolean inserted = false;
        String publishedPath = null;
        try {
            if (repository.shaExists(staged.sha256())) throw new DuplicatePhotoException("相同图片已存在或仍在删除保留期内");
            ImageAnalysis imageAnalysis = takeCachedAnalysis(metadata);
            PhotoTagsPayload manualTags = Optional.ofNullable(metadata.manualTags()).orElse(PhotoTagsPayload.empty());
            TagSet tags = tagging.merge(imageAnalysis.tags(), manualTags.categorized(), manualTags.customs());
            float[] caption = vectors.encodeText(metadata.description().isBlank() ? metadata.title() : metadata.description());
            // tag_text indexes the final merged labels, including photo-scoped manual additions.
            // The shared taxonomy stays stable in config/taxonomy.yml; only the per-photo record expands.
            float[] tagText = vectors.encodeText(tags.searchableText().isBlank() ? metadata.title() : tags.searchableText());
            Map<EmbeddingKind, float[]> embeddings = new EnumMap<>(EmbeddingKind.class);
            embeddings.put(EmbeddingKind.IMAGE, imageAnalysis.vector());
            embeddings.put(EmbeddingKind.CAPTION, caption);
            embeddings.put(EmbeddingKind.TAG_TEXT, tagText);

            UUID uuid = UUID.randomUUID(); String id = uuid.toString(); long vectorId = uuid.getMostSignificantBits() & Long.MAX_VALUE;
            Path finalPath = storage.publish(staged, id); publishedPath = finalPath.toString();
            String storedPath = storage.toStoredPath(finalPath);
            TagConfirmationStatus confirmation = metadata.tagsEdited() ? TagConfirmationStatus.CONFIRMED : TagConfirmationStatus.UNCONFIRMED;
            PhotoDraft draft = new PhotoDraft(id, vectorId, metadata.title().trim(), metadata.photographer().trim(),
                clean(metadata.yearText()), clean(metadata.sourceUrl()), clean(metadata.copyrightStatus()), metadata.description().trim(),
                storedPath, staged.sha256(), tags, confirmation);
            repository.insertPending(draft, embeddings, imageAnalysis.modelId()); inserted = true;
            vectors.upsert(id, vectorId, embeddings);
            debugJson.write(id, Map.of("photoId", id, "modelId", imageAnalysis.modelId(), "tags", tags));
            repository.activate(id);
            PhotoRecord saved = repository.find(id).orElseThrow();
            log.info("Photo save completed requestId={} photoId={} sha256={} storagePath={}", requestId(), id, staged.sha256(), storedPath);
            return saved;
        } catch (RuntimeException e) {
            log.error("Photo save failed requestId={} fileName={} sha256={} inserted={} publishedPath={} exception={}",
                requestId(), image.getOriginalFilename(), staged.sha256(), inserted, publishedPath, e.toString(), e);
            if (!inserted && publishedPath != null) storage.deletePublished(publishedPath);
            throw e;
        } finally {
            storage.discard(staged);
        }
    }

    public PhotoListItem updateTags(String id, PhotoTagsPayload manualTags) {
        PhotoRecord photo = repository.find(id).orElseThrow(() -> new PhotoNotFoundException(id));
        if (photo.status() != PhotoStatus.ACTIVE) throw new IllegalArgumentException("作品当前状态不允许编辑标签: " + photo.status());
        PhotoTagsPayload payload = Optional.ofNullable(manualTags).orElse(PhotoTagsPayload.empty());
        TagSet tags = tagging.merge(TagSet.empty(), payload.categorized(), payload.customs());
        float[] tagText = vectors.encodeText(tags.searchableText().isBlank() ? photo.title() : tags.searchableText());
        String modelId = repository.embeddingModelId(id, EmbeddingKind.TAG_TEXT);
        Map<EmbeddingKind, float[]> embeddings = new EnumMap<>(repository.embeddings(id));
        embeddings.put(EmbeddingKind.TAG_TEXT, tagText);
        repository.updateTags(id, tags, tagText, modelId);
        vectors.upsert(id, photo.vectorId(), embeddings);
        debugJson.write(id, Map.of("photoId", id, "modelId", modelId, "edited", true, "tags", tags));
        return toListItem(repository.find(id).orElseThrow());
    }

    public DuplicateCleanupResponse previewDuplicateCleanup() {
        return scanDuplicates().toResponse(0);
    }

    public DuplicateCleanupResponse cleanupDuplicatePhotos() {
        DuplicateScanResult result = scanDuplicates();
        int deleted = 0;
        for (DuplicatePhotoGroup group : result.groups()) {
            for (DuplicatePhotoEntry duplicate : group.duplicates()) {
                delete(duplicate.photo().id());
                deleted++;
            }
        }
        return result.toResponse(deleted);
    }

    /** Reuse the analysis cached by /analyze when the token is present and valid; otherwise prompt the user to re-analyze. */
    private ImageAnalysis takeCachedAnalysis(PhotoMetadataRequest metadata) {
        String token = metadata.analysisToken();
        if (token != null && !token.isBlank()) {
            CachedImageAnalysis cached = stagingCache.remove(token);
            if (cached != null && !cached.expired()) return cached.analysis();
        }
        throw new IllegalArgumentException("analysis token 缺失或已过期，请重新分析图片");
    }

    private DuplicateScanResult scanDuplicates() {
        List<DuplicatePhotoCandidate> candidates = repository.findByStatus(PhotoStatus.ACTIVE).stream()
            .map(photo -> new DuplicatePhotoCandidate(photo, toListItem(photo), imageVector(photo)))
            .toList();
        return duplicateScanner.scan(candidates, duplicateSimilarityThreshold);
    }

    private float[] imageVector(PhotoRecord photo) {
        Map<EmbeddingKind, float[]> embeddings = repository.embeddings(photo.id());
        float[] vector = embeddings.get(EmbeddingKind.IMAGE);
        if (vector == null || vector.length == 0) {
            throw new IllegalStateException("作品缺少图片向量: " + photo.id());
        }
        return vector;
    }

    public void delete(String id) {
        PhotoRecord photo = repository.find(id).orElseThrow(() -> new PhotoNotFoundException(id));
        if (photo.status() == PhotoStatus.DELETED) return;
        if (photo.status() == PhotoStatus.ACTIVE) repository.markDeleting(id);
        completeDelete(repository.find(id).orElseThrow());
    }

    private void completeDelete(PhotoRecord photo) {
        if (photo.status() != PhotoStatus.DELETING) throw new IllegalStateException("作品当前状态不允许删除: " + photo.status());
        vectors.remove(photo.id(), photo.vectorId());
        storage.moveImageToTrash(photo.storagePath(), photo.id());
        debugJson.moveToTrash(photo.id());
        repository.markDeleted(photo.id());
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recoverIncompleteOperations() {
        for (PhotoRecord photo : repository.findByStatus(PhotoStatus.ACTIVE)) {
            try {
                vectors.upsert(photo.id(), photo.vectorId(), repository.embeddings(photo.id()));
                debugJson.write(photo.id(), Map.of("photoId", photo.id(), "recovered", true, "tags", photo.tags()));
            } catch (RuntimeException ignored) { /* health exposes the unavailable index */ }
        }
        for (PhotoRecord photo : repository.findByStatus(PhotoStatus.PENDING)) {
            try {
                Map<EmbeddingKind, float[]> embeddings = repository.embeddings(photo.id());
                vectors.upsert(photo.id(), photo.vectorId(), embeddings);
                debugJson.write(photo.id(), Map.of("photoId", photo.id(), "recovered", true, "tags", photo.tags()));
                repository.activate(photo.id());
            } catch (RuntimeException ignored) { /* health remains degraded; next restart retries */ }
        }
        for (PhotoRecord photo : repository.findByStatus(PhotoStatus.DELETING)) {
            try { completeDelete(photo); } catch (RuntimeException ignored) { /* next restart retries */ }
        }
    }

    @Scheduled(cron = "${photo.cleanup-cron:0 15 3 * * *}")
    public void purgeExpiredDeletedPhotos() {
        Instant cutoff = Instant.now().minus(Duration.ofDays(retentionDays));
        for (PhotoRecord photo : repository.deletedBefore(cutoff)) {
            storage.purgeTrash(photo.id()); debugJson.purge(photo.id()); repository.purge(photo.id());
        }
    }

    @Scheduled(fixedDelayString = "${photo.analysis-cache-cleanup-ms:600000}")
    public void purgeExpiredAnalyses() {
        stagingCache.entrySet().removeIf(entry -> entry.getValue().expired());
    }

    private Map<String, List<String>> flattenTagNames(TagSet tags) {
        Map<String, List<String>> result = new LinkedHashMap<>();
        tags.categories().forEach((category, values) ->
            result.put(category, values.stream().map(TagValue::name).toList()));
        return result;
    }

    private PhotoTagsPayload toPayload(TagSet tags) {
        return new PhotoTagsPayload(flattenTagNames(tags), tags.customNames());
    }

    private String clean(String value) { return value == null || value.isBlank() ? null : value.trim(); }

    private String requestId() { return Optional.ofNullable(MDC.get("photoRequestId")).orElse("unknown"); }

    private String maskToken(String token) {
        return token == null || token.length() <= 8 ? Objects.toString(token, "") : token.substring(0, 8) + "...";
    }

    private record CachedImageAnalysis(ImageAnalysis analysis, Instant expiresAt) {
        boolean expired() { return !Instant.now().isBefore(expiresAt); }
    }
}
