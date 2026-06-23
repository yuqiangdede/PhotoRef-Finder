package com.photoref.app;

import com.photoref.metadata.PhotoRecord;
import jakarta.validation.Valid;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@RestController
@RequestMapping("/api/v1/photos")
public class PhotoController {
    private final PhotoCommandService commands;
    public PhotoController(PhotoCommandService commands) { this.commands = commands; }

    @GetMapping
    public ResponseEntity<List<PhotoListItem>> list() {
        return ResponseEntity.ok(commands.listActive());
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<PhotoRecord> add(@RequestPart("image") MultipartFile image,
                                           @Valid @RequestPart("metadata") PhotoMetadataRequest metadata) {
        return ResponseEntity.status(HttpStatus.CREATED).body(commands.add(image, metadata));
    }

    @PostMapping(value = "/analyze", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<AnalyzeResponse> analyze(@RequestPart("image") MultipartFile image) {
        return ResponseEntity.ok(commands.analyze(image));
    }

    @PutMapping("/{photoId}/tags")
    public ResponseEntity<PhotoListItem> updateTags(@PathVariable String photoId,
                                                    @Valid @RequestBody PhotoTagsUpdateRequest request) {
        return ResponseEntity.ok(commands.updateTags(photoId, request.tags()));
    }

    @GetMapping("/duplicates/preview")
    public ResponseEntity<DuplicateCleanupResponse> previewDuplicates() {
        return ResponseEntity.ok(commands.previewDuplicateCleanup());
    }

    @PostMapping("/duplicates/cleanup")
    public ResponseEntity<DuplicateCleanupResponse> cleanupDuplicates() {
        return ResponseEntity.ok(commands.cleanupDuplicatePhotos());
    }

    @DeleteMapping("/{photoId}")
    public ResponseEntity<Void> delete(@PathVariable String photoId) {
        commands.delete(photoId); return ResponseEntity.noContent().build();
    }
}
