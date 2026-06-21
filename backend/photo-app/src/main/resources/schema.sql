create table if not exists photos (
  id text primary key,
  vector_id integer not null unique,
  title text not null,
  photographer text not null,
  year_text text,
  source_url text,
  copyright_status text,
  description text not null,
  storage_path text not null,
  sha256 text not null unique,
  status text not null check(status in ('PENDING','ACTIVE','DELETING','DELETED')),
  tags_json text not null,
  tag_confirmation_status text not null default 'UNCONFIRMED' check(tag_confirmation_status in ('UNCONFIRMED','CONFIRMED')),
  created_at text not null,
  deleted_at text
);
create index if not exists idx_photos_status on photos(status);
create index if not exists idx_photos_deleted_at on photos(deleted_at);

create table if not exists tags (
  id integer primary key autoincrement,
  category text not null,
  name text not null,
  unique(category, name)
);

create table if not exists photo_tags (
  photo_id text not null references photos(id) on delete cascade,
  tag_id integer not null references tags(id),
  confidence real not null,
  source text not null,
  primary key(photo_id, tag_id)
);

create table if not exists photo_custom_tags (
  photo_id text not null references photos(id) on delete cascade,
  name text not null,
  confidence real not null,
  source text not null,
  primary key(photo_id, name)
);

create table if not exists photo_embeddings (
  photo_id text not null references photos(id) on delete cascade,
  kind text not null check(kind in ('IMAGE','CAPTION','TAG_TEXT')),
  dimension integer not null,
  model_id text not null,
  vector blob not null,
  primary key(photo_id, kind)
);
