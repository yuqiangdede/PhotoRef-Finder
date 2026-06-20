package com.photoref.storage;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;

@Service
public class PhotoStorageService {
    private static final long MAX_BYTES = 20L * 1024 * 1024;
    private static final DateTimeFormatter DATE_FOLDER = DateTimeFormatter.ofPattern("uuuu/MM/dd");
    private final Path dataDir;
    private final Path imageDir;
    private final Clock clock;
    private final ZoneId imageDateZone;

    @Autowired
    public PhotoStorageService(@Value("${photo.data-dir:./data}") String dataDir,
                               @Value("${photo.image-dir:../pics}") String imageDir,
                               @Value("${photo.image-date-zone:}") String imageDateZone) {
        this(dataDir, imageDir, imageDateZone, Clock.systemDefaultZone());
    }

    PhotoStorageService(String dataDir, String imageDir, String imageDateZone, Clock clock) {
        this.dataDir = Path.of(dataDir).toAbsolutePath().normalize();
        this.imageDir = Path.of(imageDir).toAbsolutePath().normalize();
        this.clock = clock;
        this.imageDateZone = imageDateZone == null || imageDateZone.isBlank() ? ZoneId.systemDefault() : ZoneId.of(imageDateZone.trim());
        createDirectories();
    }

    public StagedImage stage(MultipartFile file) {
        if (file == null || file.isEmpty()) throw new InvalidImageException("图片不能为空");
        if (file.getSize() > MAX_BYTES) throw new InvalidImageException("图片不能超过 20 MB");
        try {
            Path temp = Files.createTempFile(dataDir.resolve("tmp"), "upload-", ".bin");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new DigestInputStream(file.getInputStream(), digest); OutputStream out = Files.newOutputStream(temp)) {
                in.transferTo(out);
            }
            BufferedImage image = ImageIO.read(temp.toFile());
            boolean webp = isWebp(temp);
            if ((image == null && !webp) || (image != null && (image.getWidth() < 32 || image.getHeight() < 32))) {
                Files.deleteIfExists(temp); throw new InvalidImageException("仅支持有效的 JPEG、PNG 或 WebP 图片");
            }
            String extension = webp ? "webp" : detectExtension(file.getContentType(), file.getOriginalFilename());
            return new StagedImage(temp, HexFormat.of().formatHex(digest.digest()), extension);
        } catch (IOException | NoSuchAlgorithmException e) {
            throw new IllegalStateException("无法保存上传图片", e);
        }
    }

    public Path publish(StagedImage staged, String photoId) {
        Path target = imagePath(photoId, staged.extension());
        move(staged.temporaryPath(), target);
        return target;
    }

    public void discard(StagedImage staged) {
        try { Files.deleteIfExists(staged.temporaryPath()); } catch (IOException ignored) {}
    }

    public void deletePublished(String storagePath) {
        try { Files.deleteIfExists(safeStoredPath(storagePath)); }
        catch (IOException e) { throw new IllegalStateException("无法清理已发布图片", e); }
    }

    public Path moveImageToTrash(String storagePath, String photoId) {
        Path source = safeStoredPath(storagePath);
        if (!Files.exists(source)) return source;
        Path target = dataDir.resolve("trash").resolve(photoId + "-" + source.getFileName()).normalize();
        move(source, target); return target;
    }

    public void purgeTrash(String photoId) {
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(dataDir.resolve("trash"), photoId + "-*")) {
            for (Path path : stream) Files.deleteIfExists(path);
        } catch (IOException e) { throw new IllegalStateException("无法清理回收站图片", e); }
    }

    public Path dataDir() { return dataDir; }
    public Path imageRoot() { return imageDir; }
    public String toStoredPath(Path absolutePath) {
        Path normalized = absolutePath.toAbsolutePath().normalize();
        if (!normalized.startsWith(imageDir)) throw new IllegalArgumentException("图片不在项目 pics 目录中");
        return imageDir.relativize(normalized).toString().replace('\\', '/');
    }

    private Path imagePath(String id, String extension) {
        String dateFolder = LocalDate.now(clock.withZone(imageDateZone)).format(DATE_FOLDER);
        return imageDir.resolve(dateFolder).resolve(id + "." + extension).normalize();
    }

    private Path safeStoredPath(String path) {
        Path value = Path.of(path);
        Path resolved = (value.isAbsolute() ? value : imageDir.resolve(value)).toAbsolutePath().normalize();
        if (!resolved.startsWith(imageDir)) throw new IllegalArgumentException("非法图片路径");
        return resolved;
    }

    private void move(Path source, Path target) {
        try {
            Files.createDirectories(target.getParent());
            try { Files.move(source, target, StandardCopyOption.ATOMIC_MOVE); }
            catch (AtomicMoveNotSupportedException e) { Files.move(source, target, StandardCopyOption.REPLACE_EXISTING); }
        } catch (IOException e) { throw new IllegalStateException("无法移动图片文件", e); }
    }

    private void createDirectories() {
        try {
            for (String name : new String[]{"tmp", "trash", "debug-tags", "index"}) Files.createDirectories(dataDir.resolve(name));
            Files.createDirectories(imageDir);
        } catch (IOException e) { throw new IllegalStateException("无法初始化项目数据目录", e); }
    }

    private String detectExtension(String contentType, String name) {
        if ("image/png".equalsIgnoreCase(contentType)) return "png";
        if ("image/webp".equalsIgnoreCase(contentType)) return "webp";
        String lower = name == null ? "" : name.toLowerCase();
        if (lower.endsWith(".png")) return "png";
        if (lower.endsWith(".webp")) return "webp";
        return "jpg";
    }

    private boolean isWebp(Path path) throws IOException {
        byte[] header = Files.readAllBytes(path);
        return header.length >= 12 && header[0] == 'R' && header[1] == 'I' && header[2] == 'F' && header[3] == 'F'
            && header[8] == 'W' && header[9] == 'E' && header[10] == 'B' && header[11] == 'P';
    }
}
