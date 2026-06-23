"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, ImagePlus, Loader2, Pencil, Plus, Share2, Tag, Trash2, X,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useReducer, useRef, useState } from "react";

import {
  addPhoto,
  analyzePhoto,
  cleanupDuplicatePhotos,
  deletePhoto,
  listPhotos,
  previewDuplicateCleanup,
  promoteTaxonomyLabel,
  updatePhotoTags,
} from "@/lib/api";
import {
  type AnalyzeResponse, type CategorizedTagSet, type DuplicateCleanupResponse, type PhotoListItem, type PhotoMetadataRequest,
  type PhotoTagsPayload, type TaxonomyCategory, type TaxonomyPromotionResponse,
} from "@/lib/types";
import { useTaxonomy } from "@/lib/taxonomy";

const MAX_BYTES = 20 * 1024 * 1024;
const LIST_MODE_STORAGE_KEY = "photoref.manage.listMode";

type ManageView = { kind: "list" } | { kind: "add" } | { kind: "edit"; photo: PhotoListItem };
type ListMode = "detail" | "compact";
type ListFilter = "all" | "unconfirmed";
type PhotoGroup = { key: string; label: string; photos: PhotoListItem[] };
type FlatTagChip = { label: string; categoryKey?: string; categoryLabel?: string; kind: "auto" | "controlled" | "custom" };
type TagFilterKind = "controlled" | "custom";
type TagFilterOption = {
  key: string;
  label: string;
  kind: TagFilterKind;
  categoryKey?: string;
  categoryLabel?: string;
  count: number;
};

type TagDraft = {
  auto: CategorizedTagSet | null;
  categorized: Record<string, Set<string>>;
  customs: Set<string>;
  token: string | null;
  edited: boolean;
};

type TagAction =
  | { type: "SET_AUTO"; tags: CategorizedTagSet; token: string; categoryKeys: string[] }
  | { type: "TOGGLE_CATEGORIZED"; category: string; label: string }
  | { type: "REMOVE_CUSTOM"; label: string }
  | { type: "ADD_CUSTOM"; label: string }
  | { type: "PROMOTE_LOCAL"; category: string; label: string; sourceLabel?: string }
  | { type: "RESET"; categoryKeys: string[] };

export default function ManagePage() {
  const { categories, loaded: taxonomyLoaded, error: taxonomyError } = useTaxonomy();
  const [view, setView] = useState<ManageView>({ kind: "list" });
  const [listMode, setListMode] = useState<ListMode>("detail");
  const [listFilter, setListFilter] = useState<ListFilter>("all");
  const [tagFilterKeys, setTagFilterKeys] = useState<string[]>([]);
  const [modeReady, setModeReady] = useState(false);
  const [photos, setPhotos] = useState<PhotoListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<PhotoListItem | null>(null);
  const [dedupOpen, setDedupOpen] = useState(false);
  const [dedupLoading, setDedupLoading] = useState(false);
  const [dedupRunning, setDedupRunning] = useState(false);
  const [dedupError, setDedupError] = useState<string | null>(null);
  const [dedupMessage, setDedupMessage] = useState<string | null>(null);
  const [dedupPreview, setDedupPreview] = useState<DuplicateCleanupResponse | null>(null);
  const categoryLabelMap = useMemo(() => new Map(categories.map((category) => [category.key, category.label])), [categories]);
  const tagCounts = useMemo(() => buildTagCounts(photos), [photos]);
  const tagOptions = useMemo(() => buildTagFilterOptions(categories, tagCounts), [categories, tagCounts]);
  const customTagOptions = useMemo(() => tagOptions.filter((option) => option.kind === "custom"), [tagOptions]);
  const selectedTagSet = useMemo(() => new Set(tagFilterKeys), [tagFilterKeys]);
  const unconfirmedCount = useMemo(() => photos.filter((photo) => photo.tagConfirmationStatus === "UNCONFIRMED").length, [photos]);
  const visiblePhotos = useMemo(
    () => photos.filter((photo) => {
      if (listFilter === "unconfirmed" && photo.tagConfirmationStatus !== "UNCONFIRMED") return false;
      return matchesTagFilters(photo, selectedTagSet);
    }),
    [photos, listFilter, selectedTagSet]
  );
  const activeTagLabels = useMemo(
    () => tagFilterKeys.map((key) => describeTagFilterKey(key, categoryLabelMap)).filter((label): label is string => Boolean(label)),
    [categoryLabelMap, tagFilterKeys]
  );
  const hasActiveTagFilters = tagFilterKeys.length > 0;
  const hasActiveFilters = listFilter !== "all" || hasActiveTagFilters;
  const photoGroups = useMemo(() => groupPhotosByDate(visiblePhotos), [visiblePhotos]);
  const visiblePhotoCount = visiblePhotos.length;
  const listSummary = listLoading
    ? "加载中…"
    : hasActiveFilters
      ? `${visiblePhotoCount} 张命中 / 共 ${photos.length} 张`
      : `${photos.length} 张作品`;
  const emptyMessage = listFilter === "unconfirmed"
    ? (hasActiveTagFilters
      ? "没有同时符合所选标签和未确认条件的作品。"
      : "没有未确认作品。")
    : (hasActiveTagFilters
      ? "没有符合所选标签条件的作品。"
      : "经典库中暂无作品。");
  const emptyHint = hasActiveTagFilters
    ? "试试清空部分标签，或者切回“全部作品”。"
    : listFilter === "unconfirmed"
      ? "切回“全部作品”可以查看完整列表。"
      : "点击上方「添加新作品」上传第一张参考照片。";

  async function refresh() {
    setListLoading(true); setListError(null);
    try { setPhotos(await listPhotos()); }
    catch (cause) { setListError(cause instanceof Error ? cause.message : "服务暂时不可用。"); }
    finally { setListLoading(false); }
  }

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(LIST_MODE_STORAGE_KEY);
      if (stored === "detail" || stored === "compact") setListMode(stored);
    } finally {
      setModeReady(true);
    }
  }, []);

  useEffect(() => {
    if (!modeReady) return;
    window.localStorage.setItem(LIST_MODE_STORAGE_KEY, listMode);
  }, [listMode, modeReady]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await listPhotos();
        if (!cancelled) setPhotos(result);
      } catch (cause) {
        if (!cancelled) setListError(cause instanceof Error ? cause.message : "服务暂时不可用。");
      } finally {
        if (!cancelled) setListLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function confirmDelete() {
    if (!deletingId) return;
    const target = deletingId;
    const previous = photos;
    setPhotos((curr) => curr.filter((p) => p.id !== target));
    setDeletingId(null);
    setDeleteError(null);
    try { await deletePhoto(target); }
    catch (cause) {
      setPhotos(previous);
      setDeleteError(cause instanceof Error ? cause.message : "删除失败。");
    }
  }

  async function loadDedupPreview() {
    setDedupLoading(true);
    setDedupError(null);
    try {
      setDedupPreview(await previewDuplicateCleanup());
    } catch (cause) {
      setDedupError(cause instanceof Error ? cause.message : "重复清理预览失败。");
    } finally {
      setDedupLoading(false);
    }
  }

  async function runDedupCleanup() {
    setDedupRunning(true);
    setDedupError(null);
    setDedupMessage(null);
    try {
      const result = await cleanupDuplicatePhotos();
      setDedupPreview(result);
      setDedupMessage(result.deletedCount > 0
        ? `已清理 ${result.deletedCount} 张重复/近重复照片。`
        : "没有需要清理的重复/近重复照片。");
      setDedupOpen(false);
      await refresh();
    } catch (cause) {
      setDedupError(cause instanceof Error ? cause.message : "重复清理失败。");
    } finally {
      setDedupRunning(false);
    }
  }

  function toggleTagFilter(key: string) {
    setTagFilterKeys((current) => current.includes(key)
      ? current.filter((item) => item !== key)
      : [...current, key]);
  }

  if (view.kind === "add") {
    return <AddView onBack={() => setView({ kind: "list" })} onSaved={() => { setView({ kind: "list" }); void refresh(); }} />;
  }

  if (view.kind === "edit") {
    return <EditTagsView photo={view.photo} onBack={() => setView({ kind: "list" })} onSaved={(updated) => {
      setPhotos((curr) => curr.map((photo) => (photo.id === updated.id ? updated : photo)));
      setView({ kind: "list" });
    }} />;
  }

  return (
    <main className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line/80 px-5 py-4 sm:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.28em] text-muted">PhotoRef Finder</p>
            <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">管理经典摄影参考库</h1>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/" className="inline-flex items-center gap-1 text-xs text-muted transition hover:text-accent">
              <ArrowLeft className="h-3.5 w-3.5" />返回检索
            </Link>
            <button type="button" onClick={() => { setDedupOpen(true); void loadDedupPreview(); }} className="inline-flex min-h-10 items-center gap-2 border border-line px-4 text-sm font-medium transition hover:border-accent hover:text-accent">
              <Trash2 className="h-4 w-4" />一键去重
            </button>
            <button type="button" onClick={() => setView({ kind: "add" })} className="inline-flex min-h-10 items-center gap-2 bg-ink px-4 text-sm font-medium text-paper transition hover:bg-accent">
              <Plus className="h-4 w-4" />添加新作品
            </button>
          </div>
        </div>
      </header>

      <section className="px-5 py-6 sm:px-8">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.24em] text-muted">Library</p>
            <h2 className="mt-2 text-xl font-semibold">作品列表</h2>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <ListFilterToggle filter={listFilter} totalCount={photos.length} unconfirmedCount={unconfirmedCount} onChange={setListFilter} />
              <ListModeToggle mode={listMode} onChange={setListMode} />
            </div>
            <p className="text-sm text-muted">{listSummary}</p>
          </div>
        </div>

        <TagFilterPanel
          categories={categories}
          taxonomyLoaded={taxonomyLoaded}
          taxonomyError={taxonomyError}
          tagCounts={tagCounts}
          customTagOptions={customTagOptions}
          selectedTagKeys={tagFilterKeys}
          selectedTagLabels={activeTagLabels}
          onToggle={toggleTagFilter}
          onClear={() => setTagFilterKeys([])}
        />

        {deleteError ? <div className="mb-4 border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">{deleteError}</div> : null}
        {dedupMessage ? <div className="mb-4 border border-emerald-700/20 bg-emerald-50 p-4 text-sm text-emerald-800">{dedupMessage}</div> : null}
        {listError ? (
          <div className="border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">
            <p>{listError}</p>
            <button type="button" onClick={() => { void refresh(); }} className="mt-3 border border-accent px-3 py-1.5 text-xs transition hover:bg-accent hover:text-paper">重试</button>
          </div>
        ) : null}

        {listLoading ? (
          <div className="flex min-h-[240px] items-center justify-center border border-dashed border-line text-sm text-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />正在加载作品列表…
          </div>
        ) : photos.length === 0 ? (
          <div className="flex min-h-[320px] items-center justify-center border border-dashed border-line px-6 text-center">
            <div className="max-w-sm">
              <p className="text-lg font-semibold">{emptyMessage}</p>
              <p className="mt-3 text-sm leading-7 text-muted">{emptyHint}</p>
            </div>
          </div>
        ) : visiblePhotos.length === 0 ? (
          <div className="flex min-h-[320px] items-center justify-center border border-dashed border-line px-6 text-center">
            <div className="max-w-sm">
              <p className="text-lg font-semibold">{emptyMessage}</p>
              <p className="mt-3 text-sm leading-7 text-muted">{emptyHint}</p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setListFilter("all");
                    setTagFilterKeys([]);
                  }}
                  className="mt-5 border border-accent px-3 py-1.5 text-xs transition hover:bg-accent hover:text-paper"
                >
                  清空全部筛选
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {photoGroups.map((group) => (
              <PhotoGroupSection
                key={group.key}
                group={group}
                mode={listMode}
                onPreview={(photo) => setPreviewPhoto(photo)}
                onEditTags={(photo) => setView({ kind: "edit", photo })}
                onDelete={(photo) => setDeletingId(photo.id)}
              />
            ))}
          </div>
        )}
      </section>

      <DeleteConfirmDialog
        open={deletingId !== null}
        photo={photos.find((p) => p.id === deletingId) ?? null}
        onCancel={() => setDeletingId(null)}
        onConfirm={() => void confirmDelete()}
      />
      <PhotoPreviewDialog
        photo={previewPhoto}
        onClose={() => setPreviewPhoto(null)}
      />
      <DuplicateCleanupDialog
        open={dedupOpen}
        loading={dedupLoading}
        running={dedupRunning}
        error={dedupError}
        preview={dedupPreview}
        onCancel={() => setDedupOpen(false)}
        onRefresh={() => void loadDedupPreview()}
        onConfirm={() => void runDedupCleanup()}
      />
    </main>
  );
}

function ListFilterToggle({ filter, totalCount, unconfirmedCount, onChange }: {
  filter: ListFilter;
  totalCount: number;
  unconfirmedCount: number;
  onChange: (filter: ListFilter) => void;
}) {
  return (
    <div className="inline-flex items-center rounded-full border border-line bg-paper p-1 text-xs shadow-sm">
      <button
        type="button"
        onClick={() => onChange("all")}
        aria-pressed={filter === "all"}
        className={`min-h-9 rounded-full px-3 transition ${
          filter === "all" ? "bg-ink text-paper" : "text-muted hover:text-ink"
        }`}
      >
        全部作品 {totalCount}
      </button>
      <button
        type="button"
        onClick={() => onChange("unconfirmed")}
        aria-pressed={filter === "unconfirmed"}
        className={`min-h-9 rounded-full px-3 transition ${
          filter === "unconfirmed" ? "bg-ink text-paper" : "text-muted hover:text-ink"
        }`}
      >
        未确认 {unconfirmedCount}
      </button>
    </div>
  );
}

function ListModeToggle({ mode, onChange }: { mode: ListMode; onChange: (mode: ListMode) => void }) {
  return (
    <div className="inline-flex items-center rounded-full border border-line bg-paper p-1 text-xs shadow-sm">
      <button
        type="button"
        onClick={() => onChange("detail")}
        aria-pressed={mode === "detail"}
        className={`min-h-9 rounded-full px-3 transition ${
          mode === "detail" ? "bg-ink text-paper" : "text-muted hover:text-ink"
        }`}
      >
        详情模式
      </button>
      <button
        type="button"
        onClick={() => onChange("compact")}
        aria-pressed={mode === "compact"}
        className={`min-h-9 rounded-full px-3 transition ${
          mode === "compact" ? "bg-ink text-paper" : "text-muted hover:text-ink"
        }`}
      >
        紧凑模式
      </button>
    </div>
  );
}

function TagFilterPanel({
  categories,
  taxonomyLoaded,
  taxonomyError,
  tagCounts,
  customTagOptions,
  selectedTagKeys,
  selectedTagLabels,
  onToggle,
  onClear,
}: {
  categories: TaxonomyCategory[];
  taxonomyLoaded: boolean;
  taxonomyError: string | null;
  tagCounts: Map<string, number>;
  customTagOptions: TagFilterOption[];
  selectedTagKeys: string[];
  selectedTagLabels: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const categoryLabelMap = useMemo(() => new Map(categories.map((category) => [category.key, category.label])), [categories]);
  const selectedTagSet = useMemo(() => new Set(selectedTagKeys), [selectedTagKeys]);
  const controlledTagSections = useMemo(
    () => categories.map((category) => ({
      ...category,
      tags: category.tags.map((label) => ({
        key: tagFilterKey(category.key, label),
        label,
        categoryKey: category.key,
        categoryLabel: category.label,
        count: tagCounts.get(tagFilterKey(category.key, label)) ?? 0,
      })),
    })),
    [categories, tagCounts]
  );

  return (
    <section className="mb-4 border border-line bg-[#fffaf0]/40 px-3 py-2.5">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="max-w-3xl text-left"
        >
          <p className="text-[10px] uppercase tracking-[0.18em] text-muted">Tag filter</p>
          <h3 className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            <Tag className="h-4 w-4" />按标签查询作品
            {selectedTagKeys.length > 0 ? <span className="text-xs font-normal text-muted">已选 {selectedTagKeys.length}</span> : null}
          </h3>
          <p className="mt-0.5 text-xs leading-5 text-muted">
            多选后仅显示同时命中全部标签的作品。
          </p>
        </button>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="inline-flex min-h-8 items-center gap-1.5 border border-line px-2.5 text-xs transition hover:border-accent hover:text-accent"
          >
            {open ? "收起" : "展开"}
          </button>
          <button
            type="button"
            onClick={onClear}
            disabled={selectedTagKeys.length === 0}
            className="inline-flex min-h-8 items-center gap-1.5 border border-line px-2.5 text-xs transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />清空标签筛选
          </button>
        </div>
      </div>

      {selectedTagKeys.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {selectedTagKeys.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onToggle(key)}
              className="inline-flex items-center gap-1.5 border border-ink bg-ink px-2 py-0.5 text-[11px] text-paper transition hover:bg-accent"
            >
              {describeTagFilterKey(key, categoryLabelMap) ?? key}
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted">未选择标签，当前显示全部作品。</p>
      )}

      {open ? (
        <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-3">
            {taxonomyError ? (
              <div className="border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">标签分类加载失败：{taxonomyError}</div>
            ) : !taxonomyLoaded ? (
              <div className="border border-dashed border-line p-4 text-sm text-muted">正在加载标签分类…</div>
            ) : controlledTagSections.length > 0 ? (
              <div className="grid gap-2 lg:grid-cols-2">
                {controlledTagSections.map((category) => (
                  <section key={category.key} className="border border-line bg-paper p-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-xs font-medium">{category.label}</h4>
                      <span className="text-[10px] text-muted">{category.tags.length}</span>
                    </div>
                    <div className="mt-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                      {category.tags.map((tag) => {
                        const isSelected = selectedTagSet.has(tag.key);
                        return (
                          <button
                            key={tag.key}
                            type="button"
                            onClick={() => onToggle(tag.key)}
                            aria-pressed={isSelected}
                            className={`inline-flex items-center gap-2 border px-2 py-0.5 text-[11px] transition ${
                              isSelected ? "border-ink bg-ink text-paper" : "border-line bg-[#fffaf0] text-muted hover:border-accent hover:text-accent"
                            }`}
                          >
                            <span>{tag.label}</span>
                            <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${isSelected ? "bg-paper/15 text-paper" : "bg-ink/5 text-muted"}`}>
                              {tag.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="border border-dashed border-line p-4 text-sm text-muted">暂无可用的共享标签分类。</div>
            )}
          </div>

          <aside className="border border-line bg-paper p-2">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-xs font-medium">自定义标签</h4>
              <span className="text-[10px] text-muted">{customTagOptions.length}</span>
            </div>
            {customTagOptions.length > 0 ? (
              <div className="mt-2 flex max-h-52 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {customTagOptions.map((option) => {
                  const isSelected = selectedTagSet.has(option.key);
                  return (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => onToggle(option.key)}
                      aria-pressed={isSelected}
                      className={`inline-flex items-center gap-2 border px-2 py-0.5 text-[11px] transition ${
                        isSelected ? "border-accent bg-accent text-paper" : "border-line bg-[#fffaf0] text-muted hover:border-accent hover:text-accent"
                      }`}
                    >
                      <span>{option.label}</span>
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${isSelected ? "bg-paper/15 text-paper" : "bg-ink/5 text-muted"}`}>
                        {option.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="mt-2 text-xs leading-5 text-muted">当前没有任何自定义标签。</p>
            )}
            {selectedTagLabels.length > 0 ? (
              <p className="mt-2 text-xs leading-5 text-muted">已选：{selectedTagLabels.join(" · ")}</p>
            ) : null}
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function PhotoGroupSection({
  group,
  mode,
  onPreview,
  onEditTags,
  onDelete,
}: {
  group: PhotoGroup;
  mode: ListMode;
  onPreview: (photo: PhotoListItem) => void;
  onEditTags: (photo: PhotoListItem) => void;
  onDelete: (photo: PhotoListItem) => void;
}) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between border-b border-line pb-2">
        <h3 className="text-base font-semibold">{group.label}</h3>
        <span className="text-xs text-muted">{group.photos.length} 张</span>
      </div>
      <div
        className={
          mode === "compact"
            ? "grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-8 xl:grid-cols-10"
            : "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        }
      >
        {group.photos.map((photo) =>
          mode === "compact" ? (
            <CompactPhotoCard
              key={photo.id}
              photo={photo}
              onPreview={() => onPreview(photo)}
              onEditTags={() => onEditTags(photo)}
              onDelete={() => onDelete(photo)}
            />
          ) : (
            <DetailPhotoCard
              key={photo.id}
              photo={photo}
              onPreview={() => onPreview(photo)}
              onEditTags={() => onEditTags(photo)}
              onDelete={() => onDelete(photo)}
            />
          )
        )}
      </div>
    </section>
  );
}

function DetailPhotoCard({ photo, onPreview, onEditTags, onDelete }: { photo: PhotoListItem; onPreview: () => void; onEditTags: () => void; onDelete: () => void }) {
  const tagPreview = flattenPayload(photo.tags).slice(0, 8);
  return (
    <article className="flex flex-col overflow-hidden border border-line bg-paper transition hover:bg-[#fffaf0]">
      <button
        type="button"
        onClick={onPreview}
        className="group relative aspect-[4/3] overflow-hidden bg-line text-left"
        aria-label={`放大查看 ${photo.title}`}
      >
        <Image src={photo.imageUrl} alt={photo.title} fill sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw" className="object-cover" />
        <TagStatusPill status={photo.tagConfirmationStatus} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/25 via-transparent to-transparent opacity-0 transition group-hover:opacity-100" />
        <div className="pointer-events-none absolute right-2 top-2 rounded-full bg-paper/90 px-2 py-1 text-[11px] text-ink opacity-0 shadow-sm transition group-hover:opacity-100">
          点击放大
        </div>
      </button>
      <div className="flex flex-1 flex-col p-3">
        <h3 className="text-sm font-semibold leading-5">{photo.title}</h3>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted">{photo.photographer}{photo.yearText ? ` · ${photo.yearText}` : ""}</p>
        </div>
        {tagPreview.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {tagPreview.map((tag, index) => <span key={`${tag}-${index}`} className="border border-line bg-[#fffaf0] px-1.5 py-0.5 text-[11px]">{tag}</span>)}
          </div>
        ) : null}
        <div className="mt-3 flex justify-end gap-1.5">
          <button type="button" onClick={onEditTags} className="inline-flex min-h-8 items-center justify-center gap-1 border border-line px-2 text-[11px] text-muted transition hover:border-accent hover:text-accent">
            <Pencil className="h-3.5 w-3.5" />编辑标签
          </button>
          <button type="button" onClick={onDelete} aria-label="删除作品" className="inline-flex min-h-8 min-w-8 items-center justify-center gap-1 border border-line px-2 text-[11px] text-muted transition hover:border-accent hover:text-accent">
            <Trash2 className="h-3.5 w-3.5" />删除
          </button>
        </div>
      </div>
    </article>
  );
}

function CompactPhotoCard({ photo, onPreview, onEditTags, onDelete }: { photo: PhotoListItem; onPreview: () => void; onEditTags: () => void; onDelete: () => void }) {
  return (
    <article className="group relative overflow-hidden border border-line bg-paper transition hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-sm">
      <div className="relative aspect-square overflow-hidden bg-line">
        <Image
          src={photo.imageUrl}
          alt={photo.title}
          fill
          sizes="(max-width: 640px) 50vw, (max-width: 768px) 33vw, (max-width: 1024px) 20vw, (max-width: 1280px) 12vw, 10vw"
          className="object-cover transition duration-300 group-hover:scale-[1.03]"
        />
        <button
          type="button"
          onClick={onPreview}
          className="absolute inset-0 z-10 block text-left"
          aria-label={`放大查看 ${photo.title}`}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/70 via-ink/0 to-transparent opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100" />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-end p-2 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
          <span className="rounded-full bg-paper/90 px-2 py-1 text-[11px] text-ink shadow-sm">点击放大</span>
        </div>
        <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 p-2 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
          <button
            type="button"
            onClick={onEditTags}
            aria-label={`编辑 ${photo.title} 标签`}
            className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full bg-paper/95 text-ink shadow-sm ring-1 ring-black/5 transition hover:bg-accent hover:text-paper"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`删除 ${photo.title}`}
            className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full bg-paper/95 text-ink shadow-sm ring-1 ring-black/5 transition hover:bg-accent hover:text-paper"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
}

// --- List grouping + card ---

function groupPhotosByDate(photos: PhotoListItem[]): PhotoGroup[] {
  const groups = new Map<string, PhotoListItem[]>();
  [...photos]
    .sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt))
    .forEach((photo) => {
      const key = dateKey(photo.createdAt);
      groups.set(key, [...(groups.get(key) ?? []), photo]);
    });

  return Array.from(groups.entries()).map(([key, items]) => ({ key, label: dateLabel(key), photos: items }));
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function dateKey(value: string): string {
  const date = new Date(timestamp(value));
  if (Number.isNaN(date.getTime())) return "unknown";
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateLabel(key: string): string {
  if (key === "unknown") return "未知日期";
  const [year, month, day] = key.split("-");
  return `${year}年${month}月${day}日`;
}

function tagFilterKey(categoryKey: string, label: string): string {
  return `${categoryKey}::${label}`;
}

function customTagFilterKey(label: string): string {
  return `custom:${label}`;
}

function decodeTagFilterKey(key: string): { kind: TagFilterKind; label: string; categoryKey?: string } | null {
  if (key.startsWith("custom:")) {
    return { kind: "custom", label: key.slice("custom:".length) };
  }
  const separator = key.indexOf("::");
  if (separator < 0) return null;
  return {
    kind: "controlled",
    categoryKey: key.slice(0, separator),
    label: key.slice(separator + 2),
  };
}

function describeTagFilterKey(key: string, categoryLabelMap?: Map<string, string>): string | null {
  const decoded = decodeTagFilterKey(key);
  if (!decoded) return null;
  if (decoded.kind === "custom") return decoded.label;
  const categoryLabel = decoded.categoryKey ? categoryLabelMap?.get(decoded.categoryKey) ?? decoded.categoryKey : null;
  return categoryLabel ? `${categoryLabel} · ${decoded.label}` : decoded.label;
}

function buildTagCounts(photos: PhotoListItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  photos.forEach((photo) => {
    Object.entries(photo.tags.categorized).forEach(([categoryKey, labels]) => {
      labels.forEach((label) => {
        const key = tagFilterKey(categoryKey, label);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      });
    });
    photo.tags.customs.forEach((label) => {
      const key = customTagFilterKey(label);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  });
  return counts;
}

function buildTagFilterOptions(categories: TaxonomyCategory[], counts: Map<string, number>): TagFilterOption[] {
  const controlled = categories.flatMap((category) => category.tags.map((label) => ({
    key: tagFilterKey(category.key, label),
    label,
    kind: "controlled" as const,
    categoryKey: category.key,
    categoryLabel: category.label,
    count: counts.get(tagFilterKey(category.key, label)) ?? 0,
  })));

  const custom = Array.from(counts.entries())
    .filter(([key]) => key.startsWith("custom:"))
    .map(([key, count]) => ({
      key,
      label: key.slice("custom:".length),
      kind: "custom" as const,
      count,
    }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "zh-Hans-CN"));

  return [...controlled, ...custom];
}

function matchesTagFilters(photo: PhotoListItem, selectedTagSet: Set<string>): boolean {
  if (selectedTagSet.size === 0) return true;
  const photoTagSet = new Set<string>();
  Object.entries(photo.tags.categorized).forEach(([categoryKey, labels]) => {
    labels.forEach((label) => photoTagSet.add(tagFilterKey(categoryKey, label)));
  });
  photo.tags.customs.forEach((label) => photoTagSet.add(customTagFilterKey(label)));
  for (const key of selectedTagSet) {
    if (!photoTagSet.has(key)) return false;
  }
  return true;
}

function TagStatusPill({ status }: { status: PhotoListItem["tagConfirmationStatus"] }) {
  const confirmed = status === "CONFIRMED";
  return (
    <span className={`absolute left-2 top-2 rounded-full border px-2 py-1 text-[11px] font-medium tracking-wide shadow-sm ${
      confirmed ? "border-emerald-700/20 bg-emerald-50/95 text-emerald-800" : "border-amber-700/20 bg-amber-50/95 text-amber-800"
    }`}>
      {confirmed ? "已确认" : "未确认"}
    </span>
  );
}

function DeleteConfirmDialog({ open, photo, onCancel, onConfirm }: {
  open: boolean; photo: PhotoListItem | null; onCancel: () => void; onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onCancel} className="m-auto w-full max-w-md border-0 bg-transparent p-0 backdrop:bg-ink/40 md:m-auto">
      <div className="rounded-t-xl border border-line bg-paper p-5 shadow-lg md:rounded-xl">
        <h3 className="text-lg font-semibold">确认删除作品？</h3>
        {photo ? <p className="mt-2 text-sm leading-6 text-muted">将从经典库中移除「{photo.title}」（{photo.photographer}），并进入 30 天回收站保留期，保留期内无法重新入库。</p> : null}
        <div className="mt-5 flex gap-3">
          <button type="button" onClick={onCancel} className="min-h-11 flex-1 border border-line px-4 text-sm transition hover:bg-[#fffaf0]">取消</button>
          <button type="button" onClick={onConfirm} className="min-h-11 flex-1 bg-accent px-4 text-sm font-medium text-paper transition hover:bg-ink">确认删除</button>
        </div>
      </div>
    </dialog>
  );
}

function DuplicateCleanupDialog({ open, loading, running, error, preview, onCancel, onRefresh, onConfirm }: {
  open: boolean;
  loading: boolean;
  running: boolean;
  error: string | null;
  preview: DuplicateCleanupResponse | null;
  onCancel: () => void;
  onRefresh: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  const empty = preview && preview.plannedDeleteCount === 0;

  return (
    <dialog ref={ref} onClose={onCancel} className="m-auto w-full max-w-4xl border-0 bg-transparent p-0 backdrop:bg-ink/50 md:m-auto">
      <div className="max-h-[90vh] overflow-hidden border border-line bg-paper shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h3 className="text-lg font-semibold">一键去重</h3>
            <p className="mt-1 text-sm leading-6 text-muted">先按完全重复清理，再按近重复聚类清理。默认保留每组最新入库的照片。</p>
          </div>
          <button type="button" onClick={onCancel} className="min-h-9 border border-line px-3 text-xs transition hover:bg-[#fffaf0]" disabled={running}>关闭</button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex min-h-36 items-center justify-center border border-dashed border-line text-sm text-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />正在扫描重复照片…
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <InfoCard label="完全重复组" value={preview?.exactGroupCount ?? 0} />
                <InfoCard label="近重复组" value={preview?.nearGroupCount ?? 0} />
                <InfoCard label="预计删除" value={preview?.plannedDeleteCount ?? 0} />
                <InfoCard label="保留阈值" value={preview ? preview.similarityThreshold.toFixed(2) : "0.96"} />
              </div>

              <div className="border border-line bg-[#fffaf0] p-4 text-sm leading-7 text-muted">
                <p>执行后会对被判定为重复的照片使用现有删除流程，进入回收站保留期，不会硬删。</p>
                <p className="mt-1">当前策略：完全重复优先，近重复按图片向量余弦相似度 {preview ? preview.similarityThreshold.toFixed(2) : "0.96"} 判定。</p>
              </div>

              {error ? <div className="border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">{error}</div> : null}

              {empty ? (
                <div className="border border-dashed border-line px-4 py-6 text-center text-sm text-muted">没有发现可清理的重复/近重复照片。</div>
              ) : preview ? (
                <div className="space-y-3">
                  {preview.groups.map((group) => (
                    <section key={`${group.kind}-${group.keeper.id}`} className="border border-line bg-white p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs uppercase tracking-[0.22em] text-muted">{group.kind === "EXACT" ? "完全重复" : "近重复"}</p>
                          <h4 className="mt-1 text-sm font-semibold">{group.keeper.title}</h4>
                          <p className="mt-1 text-xs text-muted">{group.keeper.photographer}{group.keeper.yearText ? ` · ${group.keeper.yearText}` : ""}</p>
                        </div>
                        <div className="text-right text-xs text-muted">
                          <p>保留 1 张</p>
                          <p>删除 {group.duplicates.length} 张</p>
                          {group.similarity != null ? <p>组内最高相似度 {group.similarity.toFixed(3)}</p> : null}
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <span className="border border-emerald-700/20 bg-emerald-50 px-2 py-1 text-xs text-emerald-800">保留：{group.keeper.title}</span>
                        {group.duplicates.map((duplicate) => (
                          <span key={duplicate.photo.id} className="border border-accent/30 bg-[#fffaf0] px-2 py-1 text-xs text-accent">
                            删除：{duplicate.photo.title}
                            {duplicate.similarity != null ? ` · ${duplicate.similarity.toFixed(3)}` : ""}
                          </span>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-line px-5 py-4 sm:flex-row sm:justify-between">
          <button type="button" onClick={onRefresh} disabled={loading || running} className="min-h-11 border border-line px-4 text-sm transition hover:bg-[#fffaf0] disabled:opacity-50">
            重新扫描
          </button>
          <div className="flex gap-3">
            <button type="button" onClick={onCancel} disabled={running} className="min-h-11 border border-line px-4 text-sm transition hover:bg-[#fffaf0] disabled:opacity-50">
              取消
            </button>
            <button type="button" onClick={onConfirm} disabled={loading || running || !preview || preview.plannedDeleteCount === 0} className="inline-flex min-h-11 items-center justify-center gap-2 bg-ink px-4 text-sm font-medium text-paper transition hover:bg-accent disabled:opacity-50">
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {running ? "清理中…" : "确认清理"}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

function InfoCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="border border-line bg-white p-3">
      <p className="text-xs uppercase tracking-[0.2em] text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold">{value}</p>
    </div>
  );
}

function PhotoPreviewDialog({ photo, onClose }: {
  photo: PhotoListItem | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (photo && !node.open) node.showModal();
    if (!photo && node.open) node.close();
  }, [photo]);
  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-full max-w-6xl border-0 bg-transparent p-0 backdrop:bg-ink/60">
      {photo ? (
        <div className="grid max-h-[92vh] gap-0 overflow-hidden border border-line bg-paper shadow-2xl lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="relative min-h-[320px] bg-ink/5 lg:min-h-[72vh]">
            <Image
              src={photo.imageUrl}
              alt={photo.title}
              fill
              sizes="(max-width: 1024px) 100vw, 70vw"
              className="object-contain"
            />
          </div>
          <aside className="flex flex-col border-t border-line p-5 lg:border-l lg:border-t-0">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.22em] text-muted">Preview</p>
                <h3 className="mt-2 text-lg font-semibold leading-7">{photo.title}</h3>
                <p className="mt-1 text-sm text-muted">{photo.photographer}{photo.yearText ? ` · ${photo.yearText}` : ""}</p>
              </div>
              <button type="button" onClick={onClose} className="min-h-9 border border-line px-3 text-xs transition hover:bg-[#fffaf0]">
                关闭
              </button>
            </div>
            <div className="mt-4 space-y-4 text-sm leading-7">
              {photo.copyrightStatus ? (
                <div>
                  <p className="text-xs font-medium text-muted">版权状态</p>
                  <p className="mt-1">{photo.copyrightStatus}</p>
                </div>
              ) : null}
              {photo.sourceUrl ? (
                <a href={photo.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                  作品来源 <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              ) : null}
              <div>
                <p className="text-xs font-medium text-muted">状态</p>
                <p className="mt-1 text-sm">{photo.tagConfirmationStatus === "CONFIRMED" ? "已确认" : "未确认"}</p>
              </div>
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <p className="mb-2 text-xs font-medium text-muted">标签</p>
              <ul className="space-y-2 text-sm leading-6 text-ink">
                {flattenPayload(photo.tags).slice(0, 6).map((tag) => <li key={tag}>{tag}</li>)}
              </ul>
            </div>
          </aside>
        </div>
      ) : null}
    </dialog>
  );
}

// --- Add view ---

function AddView({ onBack, onSaved }: { onBack: () => void; onSaved: () => void }) {
  const { categories, loaded: taxonomyLoaded, error: taxonomyError } = useTaxonomy();
  const categoryKeys = useMemo(() => categories.map((c) => c.key), [categories]);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [photographer, setPhotographer] = useState("");
  const [yearText, setYearText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [copyrightStatus, setCopyrightStatus] = useState("");
  const [description, setDescription] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const analyzeRequestRef = useRef(0);

  const [tag, dispatch] = useReducer(tagReducer, createEmptyDraft([]));
  const chips = useMemo(() => buildChips(tag, categories), [tag, categories]);
  const suggestions = useMemo(() => buildSuggestions(categories, tag), [categories, tag]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

  function chooseImage(next: File | null) {
    analyzeRequestRef.current += 1;
    setFile(null);
    setPreview(null);
    dispatch({ type: "RESET", categoryKeys });
    setCustomDraft("");
    setAnalyzeError(null);
    setSubmitError(null);
    setTagsOpen(false);
    setAnalyzing(false);
    if (next && !ACCEPTED_TYPES.includes(next.type)) {
      setAnalyzeError("仅支持 JPEG、PNG 或 WebP 图片。");
      return;
    }
    if (next && next.size > MAX_BYTES) {
      setAnalyzeError("图片不能超过 20 MB。");
      return;
    }
    setFile(next);
    setPreview(next ? URL.createObjectURL(next) : null);
    if (next) void analyze(next, analyzeRequestRef.current);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const dropped = Array.from(event.dataTransfer.files).find((f) => ACCEPTED_TYPES.includes(f.type));
    if (dropped) chooseImage(dropped);
    else setAnalyzeError("拖入的文件不是有效的 JPEG、PNG 或 WebP 图片。");
  }

  async function analyze(targetFile = file, requestId = analyzeRequestRef.current + 1) {
    if (!targetFile) { setAnalyzeError("请先选择一张图片。"); return; }
    analyzeRequestRef.current = requestId;
    dispatch({ type: "RESET", categoryKeys });
    setCustomDraft("");
    setTagsOpen(false);
    setAnalyzing(true); setAnalyzeError(null);
    try {
      const result: AnalyzeResponse = await analyzePhoto(targetFile);
      if (analyzeRequestRef.current !== requestId) return;
      dispatch({ type: "SET_AUTO", tags: result.tags, token: result.token, categoryKeys });
      setTagsOpen(true);
    } catch (cause) {
      if (analyzeRequestRef.current !== requestId) return;
      setAnalyzeError(cause instanceof Error ? cause.message : "分析失败，请确认推理服务已启动。");
    } finally {
      if (analyzeRequestRef.current === requestId) setAnalyzing(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return setSubmitError("请先选择一张图片。");
    if (!title.trim() || !photographer.trim() || !description.trim()) return setSubmitError("标题、摄影师和描述为必填项。");
    if (!tag.token) return setSubmitError("请等待图片自动分析完成，或点击「重新分析」生成标签。");
    setSubmitting(true); setSubmitError(null);
    try {
      const metadata: PhotoMetadataRequest = {
        title: title.trim(), photographer: photographer.trim(), description: description.trim(),
        yearText: yearText.trim() || undefined, sourceUrl: sourceUrl.trim() || undefined,
        copyrightStatus: copyrightStatus.trim() || undefined, manualTags: dumpDraft(tag), analysisToken: tag.token, tagsEdited: tag.edited,
      };
      await addPhoto(file, metadata);
      onSaved();
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : "保存失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = file && title.trim() && photographer.trim() && description.trim() && tag.token && !submitting;

  return (
    <main className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line/80 px-5 py-4 sm:px-8">
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-muted transition hover:text-accent">
            <ArrowLeft className="h-3.5 w-3.5" />返回列表
          </button>
          <h1 className="text-sm font-semibold sm:text-base">添加新作品</h1>
          <span className="w-16" />
        </div>
      </header>

      <section className="px-5 py-6 sm:px-8">
        <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
            onDrop={handleDrop}
            className={`border border-dashed bg-[#fffaf0] p-4 transition ${dragOver ? "border-accent ring-2 ring-accent/20" : "border-line"}`}
          >
            <label className="block cursor-pointer">
              <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => chooseImage(e.target.files?.[0] ?? null)} />
              {preview ? (
                <span className="relative block aspect-[4/3] overflow-hidden"><Image src={preview} alt="待入库图片预览" fill className="object-contain" unoptimized /></span>
              ) : (
                <span className="flex min-h-48 flex-col items-center justify-center gap-3 text-center text-sm text-muted">
                  <ImagePlus className="h-8 w-8" />
                  <span>{dragOver ? "松开以载入图片" : "点击选择或拖入 JPEG、PNG、WebP 图片（≤ 20 MB）"}</span>
                </span>
              )}
              {file ? <span className="mt-3 block truncate text-xs text-muted">{file.name}</span> : null}
            </label>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="标题" required><input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} placeholder="例如 地下车库" /></Field>
            <Field label="摄影师" required><input value={photographer} onChange={(e) => setPhotographer(e.target.value)} className={inputCls} placeholder="例如 Dorothea Lange" /></Field>
            <Field label="年份"><input value={yearText} onChange={(e) => setYearText(e.target.value)} className={inputCls} placeholder="例如 1936" /></Field>
            <Field label="版权状态"><input value={copyrightStatus} onChange={(e) => setCopyrightStatus(e.target.value)} className={inputCls} placeholder="例如 public-domain" /></Field>
            <Field label="作品来源 URL" full><input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} className={inputCls} placeholder="https://…" /></Field>
            <Field label="描述" required full><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={`${inputCls} resize-none leading-7`} placeholder="一句话描述画面内容，用于生成 caption 与检索向量。" /></Field>
          </div>

          <div className="border-t border-line pt-5">
            <button type="button" onClick={() => void analyze()} disabled={!file || analyzing} className="inline-flex min-h-11 items-center gap-2 border border-ink px-4 text-sm font-medium transition hover:bg-ink hover:text-paper disabled:opacity-50">
              {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <SparklesSmall />} {analyzing ? "正在分析图片特征…（可能需要 1–3 分钟）" : tag.auto ? "重新分析图片" : "重新分析"}
            </button>
            {file && !tag.auto && !analyzing && !analyzeError ? <p className="mt-3 text-xs text-muted">选图后会自动分析；如长时间无结果，可点击重新分析。</p> : null}
            {analyzeError ? <p className="mt-3 text-sm text-accent">{analyzeError}</p> : null}
            {tag.auto ? <p className="mt-3 text-xs text-muted">CLIP 已自动打标，可在下方以平铺方式增删标签。保存时将复用本次分析结果，无需再次推理。</p> : null}
          </div>

          {(() => {
            if (!tag.auto) return null;
            if (taxonomyError) return <div className="border-t border-line pt-5 text-sm text-accent">标签分类加载失败：{taxonomyError}</div>;
            if (!taxonomyLoaded) return <div className="border-t border-line pt-5 text-sm text-muted">正在加载标签分类…</div>;
            return (
              <div className="border-t border-line pt-5">
                <button type="button" onClick={() => setTagsOpen((v) => !v)} className="flex w-full items-center justify-between text-sm font-medium">
                  <span>编辑标签（已选 {chips.length} 个，其中自定义 {tag.customs.size} 个）</span>
                  {tagsOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
                {tagsOpen ? (
                  <FlatTagEditor
                    chips={chips}
                    suggestions={suggestions}
                    customDraft={customDraft}
                    onDraftChange={setCustomDraft}
                    onAddCustom={(label) => { dispatch({ type: "ADD_CUSTOM", label }); setCustomDraft(""); }}
                    onToggleCategorized={(category, label) => dispatch({ type: "TOGGLE_CATEGORIZED", category, label })}
                    onRemoveChip={(chip) => {
                      if (chip.kind === "custom") dispatch({ type: "REMOVE_CUSTOM", label: chip.label });
                      else if (chip.categoryKey) dispatch({ type: "TOGGLE_CATEGORIZED", category: chip.categoryKey, label: chip.label });
                    }}
                  />
                ) : null}
              </div>
            );
          })()}

          {submitError ? <div className="border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">{submitError}</div> : null}

          <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:justify-end">
            <button type="button" onClick={onBack} className="min-h-11 border border-line px-5 text-sm transition hover:bg-[#fffaf0]">取消</button>
            <button type="submit" disabled={!canSubmit} className="inline-flex min-h-11 items-center justify-center gap-2 bg-ink px-5 text-sm font-medium text-paper transition hover:bg-accent disabled:opacity-50">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{submitting ? "正在保存…" : "保存到经典库"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}

// --- Edit tags ---

function EditTagsView({ photo, onBack, onSaved }: { photo: PhotoListItem; onBack: () => void; onSaved: (updated: PhotoListItem) => void }) {
  const { categories, loaded: taxonomyLoaded, error: taxonomyError, reload } = useTaxonomy();

  if (taxonomyLoaded && !taxonomyError) {
    return <EditTagsForm key={photo.id} photo={photo} categories={categories} reloadTaxonomy={reload} onBack={onBack} onSaved={onSaved} />;
  }

  return (
    <EditTagsShell photo={photo} onBack={onBack}>
      {taxonomyError ? <div className="border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">标签分类加载失败：{taxonomyError}</div> : null}
      {!taxonomyLoaded ? <div className="border border-line p-4 text-sm text-muted">正在加载标签分类…</div> : null}
    </EditTagsShell>
  );
}

function EditTagsForm({ photo, categories, reloadTaxonomy, onBack, onSaved }: {
  photo: PhotoListItem; categories: TaxonomyCategory[]; reloadTaxonomy: () => Promise<void>; onBack: () => void; onSaved: (updated: PhotoListItem) => void;
}) {
  const categoryKeys = useMemo(() => categories.map((c) => c.key), [categories]);
  const [tag, dispatch] = useReducer(tagReducer, initialDraftFromPhoto(photo, categoryKeys));
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promotionNotice, setPromotionNotice] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ label: string; categoryKey: string } | null>(null);
  const [promoting, setPromoting] = useState(false);
  const chips = useMemo(() => buildChips(tag, categories), [tag, categories]);
  const suggestions = useMemo(() => buildSuggestions(categories, tag), [categories, tag]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(null);
    try {
      onSaved(await updatePhotoTags(photo.id, dumpDraft(tag)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存标签失败，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  async function confirmPromotion() {
    if (!promotion) return;
    setPromoting(true); setError(null); setPromotionNotice(null);
    try {
      const result = await promoteTaxonomyLabel({ categoryKey: promotion.categoryKey, label: promotion.label, sourcePhotoId: photo.id });
      await reloadTaxonomy();
      dispatch({ type: "PROMOTE_LOCAL", category: result.categoryKey, label: result.label, sourceLabel: promotion.label });
      setPromotionNotice(promotionMessage(result));
      setPromotion(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "升级共享 taxonomy 失败，请稍后重试。");
    } finally {
      setPromoting(false);
    }
  }

  return (
    <EditTagsShell photo={photo} onBack={onBack}>
      <form onSubmit={submit} className="space-y-6">
        <div className="space-y-4 border-t border-line pt-5">
          <p className="text-sm font-medium">编辑标签（已选 {chips.length} 个，其中自定义 {tag.customs.size} 个）</p>
          <FlatTagEditor
            chips={chips}
            suggestions={suggestions}
            customDraft={draft}
            onDraftChange={setDraft}
            onAddCustom={(label) => { dispatch({ type: "ADD_CUSTOM", label }); setDraft(""); }}
            onToggleCategorized={(category, label) => dispatch({ type: "TOGGLE_CATEGORIZED", category, label })}
            onRemoveChip={(chip) => {
              if (chip.kind === "custom") dispatch({ type: "REMOVE_CUSTOM", label: chip.label });
              else if (chip.categoryKey) dispatch({ type: "TOGGLE_CATEGORIZED", category: chip.categoryKey, label: chip.label });
            }}
            onPromoteCustom={(label) => setPromotion({ label, categoryKey: categories[0]?.key ?? "" })}
          />
        </div>

        {promotionNotice ? <div className="border border-emerald-700/20 bg-emerald-50 p-4 text-sm text-emerald-800">{promotionNotice}</div> : null}
        {error ? <div className="border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">{error}</div> : null}

        <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:justify-end">
          <button type="button" onClick={onBack} className="min-h-11 border border-line px-5 text-sm transition hover:bg-[#fffaf0]">取消</button>
          <button type="submit" disabled={saving} className="inline-flex min-h-11 items-center justify-center gap-2 bg-ink px-5 text-sm font-medium text-paper transition hover:bg-accent disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{saving ? "正在保存…" : "保存标签"}
          </button>
        </div>
      </form>
      <PromotionDialog
        promotion={promotion}
        categories={categories}
        submitting={promoting}
        onChange={(categoryKey) => setPromotion((curr) => curr ? { ...curr, categoryKey } : curr)}
        onCancel={() => setPromotion(null)}
        onConfirm={() => void confirmPromotion()}
      />
    </EditTagsShell>
  );
}

function EditTagsShell({ photo, onBack, children }: { photo: PhotoListItem; onBack: () => void; children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line/80 px-5 py-4 sm:px-8">
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-xs text-muted transition hover:text-accent">
            <ArrowLeft className="h-3.5 w-3.5" />返回列表
          </button>
          <h1 className="text-sm font-semibold sm:text-base">编辑标签</h1>
          <span className="w-16" />
        </div>
      </header>

      <section className="px-5 py-6 sm:px-8">
        <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          <div className="order-2 min-w-0 lg:order-1">{children}</div>
          <aside className="order-1 lg:sticky lg:top-6 lg:order-2">
            <div className="border border-line bg-[#fffaf0] p-4">
              <div className="relative aspect-[4/3] overflow-hidden bg-line">
                <Image src={photo.imageUrl} alt={photo.title} fill sizes="(max-width: 1024px) 100vw, 320px" className="object-cover" />
              </div>
              <div className="mt-4">
                <p className="text-xs uppercase tracking-[0.2em] text-muted">Photo</p>
                <h2 className="mt-1 font-semibold leading-6">{photo.title}</h2>
                <p className="mt-1 text-sm text-muted">{photo.photographer}{photo.yearText ? ` · ${photo.yearText}` : ""}</p>
                <p className="mt-3 text-xs leading-5 text-muted">可先按照片级编辑自定义标签；只有点“升为共享”时，标签才会写入共享 taxonomy。</p>
              </div>
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}

function FlatTagEditor({ chips, suggestions, customDraft, onDraftChange, onAddCustom, onToggleCategorized, onRemoveChip, onPromoteCustom }: {
  chips: FlatTagChip[];
  suggestions: FlatTagChip[];
  customDraft: string;
  onDraftChange: (value: string) => void;
  onAddCustom: (label: string) => void;
  onToggleCategorized: (category: string, label: string) => void;
  onRemoveChip: (chip: FlatTagChip) => void;
  onPromoteCustom?: (label: string) => void;
}) {
  const suggestionGroups = groupSuggestions(suggestions);
  return (
    <div className="mt-4 space-y-4">
      <div>
        <p className="mb-2 text-xs font-medium text-muted">当前标签</p>
        {chips.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {chips.map((chip) => <TagChip key={chipKey(chip)} chip={chip} onRemove={() => onRemoveChip(chip)} onPromoteCustom={onPromoteCustom} />)}
          </div>
        ) : <p className="text-sm text-muted">暂无标签。</p>}
      </div>
      <div className="flex gap-2">
        <input
          value={customDraft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAddCustom(customDraft);
            }
          }}
          className="min-h-10 flex-1 border border-line bg-[#fffaf0] px-3 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
          placeholder="新增自定义标签，不需要先选分类"
        />
        <button type="button" onClick={() => onAddCustom(customDraft)} className="min-h-10 border border-line px-3 text-xs transition hover:border-accent hover:text-accent">添加</button>
      </div>
      {suggestionGroups.length > 0 ? (
        <div>
          <p className="mb-2 text-xs font-medium text-muted">共享标签候选（按分类）</p>
          <div className="max-h-72 space-y-3 overflow-y-auto border border-line/60 bg-[#fffaf0]/40 p-3">
            {suggestionGroups.map((group) => (
              <section key={group.key}>
                <div className="mb-1.5 flex items-baseline gap-2">
                  <h4 className="text-xs font-medium text-ink">{group.label}</h4>
                  <span className="text-[10px] text-muted">{group.items.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {group.items.map((chip) => (
                    <button key={chipKey(chip)} type="button" onClick={() => chip.categoryKey && onToggleCategorized(chip.categoryKey, chip.label)} className="border border-line px-2.5 py-1 text-xs text-muted transition hover:border-accent hover:text-accent">
                      {chip.label}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TagChip({ chip, onRemove, onPromoteCustom }: { chip: FlatTagChip; onRemove: () => void; onPromoteCustom?: (label: string) => void }) {
  const custom = chip.kind === "custom";
  return (
    <span className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs ${custom ? "border-accent/50 bg-[#fffaf0] text-accent" : "border-ink bg-ink text-paper"}`} title={chip.categoryLabel}>
      {chip.label}{chip.kind === "auto" ? " ·自动" : custom ? " ·自定义" : ""}
      <button type="button" onClick={onRemove} className="ml-1 rounded-full px-1 transition hover:bg-paper/20" aria-label={`删除 ${chip.label}`}>×</button>
      {custom && onPromoteCustom ? (
        <button type="button" onClick={() => onPromoteCustom(chip.label)} className="ml-1 inline-flex items-center gap-1 border-l border-accent/30 pl-1.5 text-[11px] transition hover:text-ink">
          <Share2 className="h-3 w-3" />升为共享
        </button>
      ) : null}
    </span>
  );
}

function PromotionDialog({ promotion, categories, submitting, onChange, onCancel, onConfirm }: {
  promotion: { label: string; categoryKey: string } | null;
  categories: TaxonomyCategory[];
  submitting: boolean;
  onChange: (categoryKey: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (promotion && !node.open) node.showModal();
    if (!promotion && node.open) node.close();
  }, [promotion]);
  return (
    <dialog ref={ref} onClose={onCancel} className="m-auto w-full max-w-lg border-0 bg-transparent p-0 backdrop:bg-ink/40">
      <div className="border border-line bg-paper p-5 shadow-lg">
        <h3 className="text-lg font-semibold">升为共享标签</h3>
        <p className="mt-2 text-sm leading-6 text-muted">请选择「{promotion?.label}」要加入的共享 taxonomy 分类。只有确认后才会写入全局词表。</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {categories.map((category) => (
            <label key={category.key} className={`flex cursor-pointer items-center gap-2 border p-3 text-sm transition ${promotion?.categoryKey === category.key ? "border-accent bg-[#fffaf0]" : "border-line hover:border-accent"}`}>
              <input type="radio" name="promotion-category" checked={promotion?.categoryKey === category.key} onChange={() => onChange(category.key)} />
              <span>{category.label}</span>
              <span className="ml-auto text-xs text-muted">{category.tags.length}</span>
            </label>
          ))}
        </div>
        <div className="mt-5 flex gap-3">
          <button type="button" onClick={onCancel} disabled={submitting} className="min-h-11 flex-1 border border-line px-4 text-sm transition hover:bg-[#fffaf0] disabled:opacity-50">取消</button>
          <button type="button" onClick={onConfirm} disabled={submitting || !promotion?.categoryKey} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 bg-ink px-4 text-sm font-medium text-paper transition hover:bg-accent disabled:opacity-50">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{submitting ? "升级中…" : "确认升级"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

// --- Tag helpers ---

function tagReducer(state: TagDraft, action: TagAction): TagDraft {
  switch (action.type) {
    case "SET_AUTO": {
      const categorized = emptyCategorized(action.categoryKeys.length ? action.categoryKeys : Object.keys(action.tags));
      Object.entries(action.tags).forEach(([category, labels]) => {
        categorized[category] = new Set(labels);
      });
      return { auto: action.tags, categorized, customs: new Set(), token: action.token, edited: false };
    }
    case "TOGGLE_CATEGORIZED": {
      const categorized = { ...state.categorized, [action.category]: new Set(state.categorized[action.category] ?? new Set()) };
      if (categorized[action.category].has(action.label)) categorized[action.category].delete(action.label);
      else categorized[action.category].add(action.label);
      return { ...state, categorized, edited: true };
    }
    case "ADD_CUSTOM": {
      const clean = action.label.trim();
      if (!clean || hasLabel(state, clean)) return state;
      return { ...state, customs: new Set([...state.customs, clean]), edited: true };
    }
    case "REMOVE_CUSTOM": {
      const customs = new Set(state.customs);
      customs.delete(action.label);
      return { ...state, customs, edited: true };
    }
    case "PROMOTE_LOCAL": {
      const customs = new Set(state.customs);
      customs.delete(action.sourceLabel ?? action.label);
      customs.delete(action.label);
      const categorized = { ...state.categorized, [action.category]: new Set(state.categorized[action.category] ?? new Set()) };
      categorized[action.category].add(action.label);
      return { ...state, categorized, customs };
    }
    case "RESET":
      return createEmptyDraft(action.categoryKeys);
    default:
      return state;
  }
}

function createEmptyDraft(categoryKeys: string[]): TagDraft {
  return { auto: null, categorized: emptyCategorized(categoryKeys), customs: new Set(), token: null, edited: false };
}

function emptyCategorized(keys: string[]): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {};
  keys.forEach((key) => { out[key] = new Set<string>(); });
  return out;
}

function initialDraftFromPhoto(photo: PhotoListItem, categoryKeys: string[]): TagDraft {
  const payload = normalizePayload(photo.tags);
  const categorized = emptyCategorized([...new Set([...categoryKeys, ...Object.keys(payload.categorized)])]);
  Object.entries(payload.categorized).forEach(([category, labels]) => { categorized[category] = new Set(labels); });
  return { auto: null, categorized, customs: new Set(payload.customs), token: null, edited: false };
}

function dumpDraft(tag: TagDraft): PhotoTagsPayload {
  const categorized: CategorizedTagSet = {};
  Object.entries(tag.categorized).forEach(([category, labels]) => {
    const values = Array.from(labels).map((label) => label.trim()).filter(Boolean);
    if (values.length) categorized[category] = values;
  });
  return { categorized, customs: Array.from(tag.customs).map((label) => label.trim()).filter(Boolean) };
}

function normalizePayload(value: PhotoTagsPayload | CategorizedTagSet): PhotoTagsPayload {
  if ("categorized" in value || "customs" in value) {
    const payload = value as PhotoTagsPayload;
    return { categorized: payload.categorized ?? {}, customs: payload.customs ?? [] };
  }
  return { categorized: value as CategorizedTagSet, customs: [] };
}

function flattenPayload(value: PhotoTagsPayload | CategorizedTagSet): string[] {
  const payload = normalizePayload(value);
  return [...Object.values(payload.categorized).flat(), ...payload.customs];
}

function buildChips(tag: TagDraft, categories: TaxonomyCategory[]): FlatTagChip[] {
  const byKey = new Map(categories.map((category) => [category.key, category.label]));
  const chips: FlatTagChip[] = [];
  Object.entries(tag.categorized).forEach(([category, labels]) => {
    labels.forEach((label) => {
      chips.push({
        label,
        categoryKey: category,
        categoryLabel: byKey.get(category) ?? category,
        kind: tag.auto?.[category]?.includes(label) ? "auto" : "controlled",
      });
    });
  });
  tag.customs.forEach((label) => chips.push({ label, kind: "custom" }));
  return chips.sort((left, right) => left.label.localeCompare(right.label, "zh-Hans-CN"));
}

function buildSuggestions(categories: TaxonomyCategory[], tag: TagDraft): FlatTagChip[] {
  return categories.flatMap((category) => category.tags
    .filter((label) => !(tag.categorized[category.key]?.has(label)))
    .map((label) => ({ label, categoryKey: category.key, categoryLabel: category.label, kind: "controlled" as const })));
}

function groupSuggestions(suggestions: FlatTagChip[]): { key: string; label: string; items: FlatTagChip[] }[] {
  const groups = new Map<string, { key: string; label: string; items: FlatTagChip[] }>();
  suggestions.forEach((chip) => {
    const key = chip.categoryKey ?? "uncategorized";
    const group = groups.get(key) ?? { key, label: chip.categoryLabel ?? key, items: [] };
    group.items.push(chip);
    groups.set(key, group);
  });
  return Array.from(groups.values());
}

function hasLabel(tag: TagDraft, label: string): boolean {
  const clean = label.trim();
  if (Array.from(tag.customs).some((value) => value === clean)) return true;
  return Object.values(tag.categorized).some((labels) => labels.has(clean));
}

function chipKey(chip: FlatTagChip): string {
  return `${chip.kind}:${chip.categoryKey ?? "custom"}:${chip.label}`;
}

function Field({ label, required, full, children }: { label: string; required?: boolean; full?: boolean; children: React.ReactNode }) {
  return (
    <label className={`block ${full ? "lg:col-span-2" : ""}`}>
      <span className="mb-1.5 block text-xs font-medium text-muted">{label}{required ? " *" : ""}</span>
      {children}
    </label>
  );
}

const inputCls = "min-h-11 w-full border border-line bg-[#fffaf0] px-3 py-2 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20";

function promotionMessage(result: TaxonomyPromotionResponse): string {
  if (result.status === "already_exists") {
    return result.inferenceMessage
      ? `共享 taxonomy 已包含「${result.label}」，但当前照片迁移有提示：${result.inferenceMessage}`
      : `共享 taxonomy 已包含「${result.label}」，已刷新当前标签分类。`;
  }
  if (!result.reloadedInference) {
    return `已将「${result.label}」写入共享 taxonomy，但推理服务尚未刷新：${result.inferenceMessage ?? "后续自动分析暂未吃到新词。"}`;
  }
  return result.inferenceMessage
    ? `已将「${result.label}」升级到共享 taxonomy，但有提示：${result.inferenceMessage}`
    : `已将「${result.label}」升级到共享 taxonomy，后续自动分析也会使用它。`;
}

function SparklesSmall() {
  return <span className="text-xs">✦</span>;
}
