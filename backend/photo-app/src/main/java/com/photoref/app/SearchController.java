package com.photoref.app;

import com.photoref.display.*;
import com.photoref.search.PhotoSearchService;
import com.photoref.storage.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/search")
public class SearchController {
    private final PhotoSearchService search;
    private final DisplayMapper display;
    private final PhotoStorageService storage;
    public SearchController(PhotoSearchService search, DisplayMapper display, PhotoStorageService storage) {
        this.search = search; this.display = display; this.storage = storage;
    }

    @PostMapping("/text")
    public SearchResponse text(@Valid @RequestBody TextSearchRequest request) {
        return display.map(search.searchText(request.text().trim(), request.limit()));
    }

    @PostMapping(value = "/image", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public SearchResponse image(@RequestPart("image") MultipartFile image,
                                @RequestParam(defaultValue = "5") @Min(1) @Max(20) int limit,
                                @RequestParam(defaultValue = "") String mode) {
        StagedImage staged = storage.stage(image);
        try { return display.map(search.searchImage(staged.temporaryPath(), limit, mode)); }
        finally { storage.discard(staged); }
    }

    public record TextSearchRequest(@NotBlank String text, @Min(1) @Max(20) int limit) {
        public TextSearchRequest { if (limit == 0) limit = 5; }
    }
}
