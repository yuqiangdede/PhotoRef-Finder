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

import java.nio.file.Path;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class PhotoCommandService {
    private final PhotoStorageService storage;
    private final DebugJsonStore debugJson;
    private final PhotoRepository repository;
    private final TaggingService tagging;
    private final VectorIndexClient vectors;
    private final int retentionDays;
    /** Single-use cache of CLIP image analyses, keyed by token returned from /analyze. Lets /photos skip a second CLIP run. */
    private final Map<String, ImageAnalysis> stagingCache = new ConcurrentHashMap<>();

    public PhotoCommandService(PhotoStorageService storage, DebugJsonStore debugJson, PhotoRepository repository,
                               TaggingService tagging, VectorIndexClient vectors,
                               @Value("${photo.delete-retention-days:30}") int retentionDays) {
        this.storage = storage; this.debugJson = debugJson; this.repository = repository;
        this.tagging = tagging; this.vectors = vectors; this.retentionDays = retentionDays;
    }

    /** List all ACTIVE photos for the manage page. */
    public List<PhotoListItem> listActive() {
        return repository.findByStatus(PhotoStatus.ACTIVE).stream()
            .map(this::toListItem).toList();
    }

    private PhotoListItem toListItem(PhotoRecord photo) {
        Map<String, List<String>> tagNames = new LinkedHashMap<>();
        photo.tags().categories().forEach((category, values) ->
            tagNames.put(category, values.stream().map(TagValue::name).toList()));
        return new PhotoListItem(photo.id(), photo.title(), photo.photographer(), photo.yearText(), photo.sourceUrl(),
            photo.copyrightStatus(), DisplayMapper.mediaUrl(photo.storagePath()), photo.createdAt(), tagNames);
    }

    /** Analyze an uploaded image without persisting it. Returns auto-detected tags + a single-use token for the add flow. */
    public AnalyzeResponse analyze(MultipartFile image) {
        StagedImage staged = storage.stage(image);
        try {
            ImageAnalysis analysis = vectors.analyzeImage(staged.temporaryPath());
            String token = UUID.randomUUID().toString();
            stagingCache.put(token, analysis);
            return new AnalyzeResponse(analysis.tags(), analysis.modelId(), token);
        } finally {
            storage.discard(staged);
        }
    }

    public PhotoRecord add(MultipartFile image, PhotoMetadataRequest metadata) {
        StagedImage staged = storage.stage(image);
        boolean inserted = false;
        String publishedPath = null;
        try {
            if (repository.shaExists(staged.sha256())) throw new DuplicatePhotoException("相同图片已存在或仍在删除保留期内");
            ImageAnalysis imageAnalysis = takeCachedAnalysis(metadata);
            TagSet tags = tagging.merge(imageAnalysis.tags(), metadata.manualTags());
            float[] caption = vectors.encodeText(metadata.description().isBlank() ? metadata.title() : metadata.description());
            float[] tagText = vectors.encodeText(tags.searchableText().isBlank() ? metadata.title() : tags.searchableText());
            Map<EmbeddingKind, float[]> embeddings = new EnumMap<>(EmbeddingKind.class);
            embeddings.put(EmbeddingKind.IMAGE, imageAnalysis.vector());
            embeddings.put(EmbeddingKind.CAPTION, caption);
            embeddings.put(EmbeddingKind.TAG_TEXT, tagText);

            UUID uuid = UUID.randomUUID(); String id = uuid.toString(); long vectorId = uuid.getMostSignificantBits() & Long.MAX_VALUE;
            Path finalPath = storage.publish(staged, id); publishedPath = finalPath.toString();
            String storedPath = storage.toStoredPath(finalPath);
            PhotoDraft draft = new PhotoDraft(id, vectorId, metadata.title().trim(), metadata.photographer().trim(),
                clean(metadata.yearText()), clean(metadata.sourceUrl()), clean(metadata.copyrightStatus()), metadata.description().trim(),
                storedPath, staged.sha256(), tags);
            repository.insertPending(draft, embeddings, imageAnalysis.modelId()); inserted = true;
            vectors.upsert(id, vectorId, embeddings);
            debugJson.write(id, Map.of("photoId", id, "modelId", imageAnalysis.modelId(), "tags", tags));
            repository.activate(id);
            return repository.find(id).orElseThrow();
        } catch (RuntimeException e) {
            if (!inserted && publishedPath != null) storage.deletePublished(publishedPath);
            throw e;
        } finally {
            storage.discard(staged);
        }
    }

    /** Reuse the analysis cached by /analyze when the token is present and valid; otherwise prompt the user to re-analyze. */
    private ImageAnalysis takeCachedAnalysis(PhotoMetadataRequest metadata) {
        String token = metadata.analysisToken();
        if (token != null && !token.isBlank()) {
            ImageAnalysis cached = stagingCache.remove(token);
            if (cached != null) return cached;
        }
        throw new IllegalArgumentException("analysis token 缺失或已过期，请重新分析图片");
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

    private String clean(String value) { return value == null || value.isBlank() ? null : value.trim(); }
}
