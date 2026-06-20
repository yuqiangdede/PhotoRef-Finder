package com.photoref.storage;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import java.io.IOException;
import java.nio.file.*;

@Service
public class DebugJsonStore {
    private final ObjectMapper json;
    private final PhotoStorageService storage;

    public DebugJsonStore(ObjectMapper json, PhotoStorageService storage) { this.json = json; this.storage = storage; }

    public void write(String photoId, Object value) {
        Path target = activePath(photoId); Path temp = target.resolveSibling(target.getFileName() + ".tmp");
        try {
            json.writerWithDefaultPrettyPrinter().writeValue(temp.toFile(), value);
            try { Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
            catch (AtomicMoveNotSupportedException e) { Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING); }
        } catch (IOException e) { throw new IllegalStateException("无法写入调试标签 JSON", e); }
        finally { try { Files.deleteIfExists(temp); } catch (IOException ignored) {} }
    }

    public void moveToTrash(String photoId) {
        Path source = activePath(photoId); if (!Files.exists(source)) return;
        Path target = storage.dataDir().resolve("trash").resolve(photoId + "-tags.json");
        try { Files.move(source, target, StandardCopyOption.REPLACE_EXISTING); }
        catch (IOException e) { throw new IllegalStateException("无法移动标签 JSON", e); }
    }

    public void purge(String photoId) {
        try { Files.deleteIfExists(storage.dataDir().resolve("trash").resolve(photoId + "-tags.json")); }
        catch (IOException e) { throw new IllegalStateException("无法清理标签 JSON", e); }
    }

    private Path activePath(String id) { return storage.dataDir().resolve("debug-tags").resolve(id + ".json"); }
}
