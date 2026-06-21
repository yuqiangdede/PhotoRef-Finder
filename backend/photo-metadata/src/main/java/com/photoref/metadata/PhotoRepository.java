package com.photoref.metadata;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.nio.*;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.*;
import java.util.*;

@Repository
public class PhotoRepository implements InitializingBean {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public PhotoRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    @Override
    public void afterPropertiesSet() {
        jdbc.execute("""
            create table if not exists photo_custom_tags (
              photo_id text not null references photos(id) on delete cascade,
              name text not null,
              confidence real not null,
              source text not null,
              primary key(photo_id, name)
            )
            """);
        List<String> columns = jdbc.query("PRAGMA table_info(photos)", (rs, rowNum) -> rs.getString("name"));
        if (columns.contains("tag_confirmation_status")) return;
        jdbc.execute("""
            alter table photos add column tag_confirmation_status text not null default 'UNCONFIRMED'
            """);
    }

    public boolean shaExists(String sha256) {
        Integer count = jdbc.queryForObject("select count(*) from photos where sha256 = ?", Integer.class, sha256);
        return count != null && count > 0;
    }

    @Transactional
    public void insertPending(PhotoDraft draft, Map<EmbeddingKind, float[]> embeddings, String modelId) {
        jdbc.update("""
            insert into photos(id, vector_id, title, photographer, year_text, source_url, copyright_status,
              description, storage_path, sha256, status, tags_json, tag_confirmation_status, created_at)
            values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """, draft.id(), draft.vectorId(), draft.title(), draft.photographer(), draft.yearText(),
            draft.sourceUrl(), draft.copyrightStatus(), draft.description(), draft.storagePath(), draft.sha256(),
            PhotoStatus.PENDING.name(), toJson(draft.tags()), draft.tagConfirmationStatus().name(), Instant.now().toString());
        embeddings.forEach((kind, vector) -> jdbc.update("""
            insert into photo_embeddings(photo_id, kind, dimension, model_id, vector) values(?,?,?,?,?)
            """, draft.id(), kind.name(), vector.length, modelId, toBytes(vector)));
        saveTags(draft.id(), draft.tags());
    }

    public void activate(String id) {
        jdbc.update("update photos set status = ? where id = ? and status = ?", PhotoStatus.ACTIVE.name(), id, PhotoStatus.PENDING.name());
    }

    public Optional<PhotoRecord> find(String id) {
        return jdbc.query("select * from photos where id = ?", mapper(), id).stream().findFirst();
    }

    public List<PhotoRecord> findActive(Collection<String> ids) {
        if (ids.isEmpty()) return List.of();
        String placeholders = String.join(",", Collections.nCopies(ids.size(), "?"));
        return jdbc.query("select * from photos where status = 'ACTIVE' and id in (" + placeholders + ")", mapper(), ids.toArray());
    }

    public List<PhotoRecord> findByStatus(PhotoStatus status) {
        return jdbc.query("select * from photos where status = ?", mapper(), status.name());
    }

    public boolean markDeleting(String id) {
        return jdbc.update("update photos set status = ? where id = ? and status = ?", PhotoStatus.DELETING.name(), id, PhotoStatus.ACTIVE.name()) > 0;
    }

    public void markDeleted(String id) {
        jdbc.update("update photos set status = ?, deleted_at = ? where id = ?", PhotoStatus.DELETED.name(), Instant.now().toString(), id);
    }

    public List<PhotoRecord> deletedBefore(Instant cutoff) {
        return jdbc.query("select * from photos where status = ? and deleted_at < ?", mapper(), PhotoStatus.DELETED.name(), cutoff.toString());
    }

    @Transactional
    public void purge(String id) {
        Integer deleted = jdbc.queryForObject("select count(*) from photos where id = ? and status = ?", Integer.class, id, PhotoStatus.DELETED.name());
        if (deleted == null || deleted == 0) return;
        jdbc.update("delete from photo_embeddings where photo_id = ?", id);
        jdbc.update("delete from photo_tags where photo_id = ?", id);
        jdbc.update("delete from photo_custom_tags where photo_id = ?", id);
        jdbc.update("delete from photos where id = ?", id);
        jdbc.update("delete from tags where id not in (select tag_id from photo_tags)");
    }

    public long activeCount() {
        Long count = jdbc.queryForObject("select count(*) from photos where status = 'ACTIVE'", Long.class);
        return count == null ? 0 : count;
    }

    public Map<EmbeddingKind, float[]> embeddings(String id) {
        Map<EmbeddingKind, float[]> result = new EnumMap<>(EmbeddingKind.class);
        jdbc.query("select kind, vector from photo_embeddings where photo_id = ?", rs -> {
            result.put(EmbeddingKind.valueOf(rs.getString("kind")), fromBytes(rs.getBytes("vector")));
        }, id);
        return result;
    }

    public String embeddingModelId(String id, EmbeddingKind kind) {
        List<String> models = jdbc.query("select model_id from photo_embeddings where photo_id = ? and kind = ?",
            (rs, rowNum) -> rs.getString("model_id"), id, kind.name());
        return models.stream().findFirst().orElse("unknown");
    }

    @Transactional
    public void updateTags(String id, TagSet tags, float[] tagTextVector, String modelId) {
        jdbc.update("update photos set tags_json = ?, tag_confirmation_status = ? where id = ?",
            toJson(tags), TagConfirmationStatus.CONFIRMED.name(), id);
        jdbc.update("delete from photo_tags where photo_id = ?", id);
        jdbc.update("delete from photo_custom_tags where photo_id = ?", id);
        saveTags(id, tags);
        jdbc.update("""
            update photo_embeddings set dimension = ?, model_id = ?, vector = ? where photo_id = ? and kind = ?
            """, tagTextVector.length, modelId, toBytes(tagTextVector), id, EmbeddingKind.TAG_TEXT.name());
    }

    private void saveTags(String photoId, TagSet tags) {
        tags.categories().forEach((category, values) -> values.forEach(tag -> {
            jdbc.update("insert into tags(category, name) values(?, ?) on conflict(category, name) do nothing", category, tag.name());
            Long tagId = jdbc.queryForObject("select id from tags where category = ? and name = ?", Long.class, category, tag.name());
            jdbc.update("insert into photo_tags(photo_id, tag_id, confidence, source) values(?,?,?,?)", photoId, tagId, tag.confidence(), tag.source());
        }));
        tags.customs().forEach(tag -> jdbc.update("""
            insert into photo_custom_tags(photo_id, name, confidence, source) values(?,?,?,?)
            """, photoId, tag.name(), tag.confidence(), tag.source()));
    }

    private RowMapper<PhotoRecord> mapper() {
        return (rs, rowNum) -> new PhotoRecord(
            rs.getString("id"), rs.getLong("vector_id"), rs.getString("title"), rs.getString("photographer"),
            rs.getString("year_text"), rs.getString("source_url"), rs.getString("copyright_status"),
            rs.getString("description"), rs.getString("storage_path"), rs.getString("sha256"),
            PhotoStatus.valueOf(rs.getString("status")), Instant.parse(rs.getString("created_at")),
            parseInstant(rs.getString("deleted_at")), fromJson(rs.getString("tags_json")),
            TagConfirmationStatus.valueOf(Optional.ofNullable(rs.getString("tag_confirmation_status")).orElse(TagConfirmationStatus.UNCONFIRMED.name()))
        );
    }

    private Instant parseInstant(String value) { return value == null ? null : Instant.parse(value); }
    private String toJson(TagSet tags) {
        try { return json.writeValueAsString(tags); } catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    private TagSet fromJson(String value) {
        try { return json.readValue(value, TagSet.class); } catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    private byte[] toBytes(float[] values) {
        ByteBuffer buffer = ByteBuffer.allocate(values.length * Float.BYTES).order(ByteOrder.LITTLE_ENDIAN);
        buffer.asFloatBuffer().put(values); return buffer.array();
    }
    private float[] fromBytes(byte[] bytes) {
        FloatBuffer buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        float[] values = new float[buffer.remaining()]; buffer.get(values); return values;
    }
}
