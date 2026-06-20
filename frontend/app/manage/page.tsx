"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft, ChevronDown, ChevronRight, ImagePlus, Loader2, Plus, Trash2,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { addPhoto, analyzePhoto, deletePhoto, listPhotos } from "@/lib/api";
import {
  type AnalyzeResponse, type PhotoListItem, type PhotoMetadataRequest, type TagSet,
} from "@/lib/types";
import { useTaxonomy } from "@/lib/taxonomy";

const MAX_BYTES = 20 * 1024 * 1024;

export default function ManagePage() {
  const [view, setView] = useState<"list" | "add">("list");
  const [photos, setPhotos] = useState<PhotoListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function refresh() {
    setListLoading(true); setListError(null);
    try { setPhotos(await listPhotos()); }
    catch (cause) { setListError(cause instanceof Error ? cause.message : "服务暂时不可用。"); }
    finally { setListLoading(false); }
  }

  // Initial load: listLoading already defaults to true, so we only set state after the await.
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

  if (view === "add") {
    return <AddView onBack={() => setView("list")} onSaved={() => { setView("list"); void refresh(); }} />;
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
            <button type="button" onClick={() => setView("add")} className="inline-flex min-h-10 items-center gap-2 bg-ink px-4 text-sm font-medium text-paper transition hover:bg-accent">
              <Plus className="h-4 w-4" />添加新作品
            </button>
          </div>
        </div>
      </header>

      <section className="px-5 py-6 sm:px-8">
        <div className="mb-5 flex items-end justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.24em] text-muted">Library</p>
            <h2 className="mt-2 text-xl font-semibold">作品列表</h2>
          </div>
          <p className="text-sm text-muted">{listLoading ? "加载中…" : `${photos.length} 张作品`}</p>
        </div>

        {deleteError ? <div className="mb-4 border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">{deleteError}</div> : null}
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
              <p className="text-lg font-semibold">经典库中暂无作品</p>
              <p className="mt-3 text-sm leading-7 text-muted">点击上方「添加新作品」上传第一张参考照片。</p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {photos.map((photo) => <PhotoCard key={photo.id} photo={photo} onDelete={() => setDeletingId(photo.id)} />)}
          </div>
        )}
      </section>

      <DeleteConfirmDialog
        open={deletingId !== null}
        photo={photos.find((p) => p.id === deletingId) ?? null}
        onCancel={() => setDeletingId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </main>
  );
}

// --- List card ---

function PhotoCard({ photo, onDelete }: { photo: PhotoListItem; onDelete: () => void }) {
  const { labels } = useTaxonomy();
  const tagPreview = Object.keys(photo.tags).filter((c) => photo.tags[c]?.length).slice(0, 3);
  return (
    <article className="flex flex-col overflow-hidden border border-line bg-paper transition hover:bg-[#fffaf0]">
      <div className="relative aspect-[4/3] overflow-hidden bg-line">
        <Image src={photo.imageUrl} alt={photo.title} fill sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw" className="object-cover" />
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-semibold leading-6">{photo.title}</h3>
        <p className="mt-1 text-sm text-muted">{photo.photographer}{photo.yearText ? ` · ${photo.yearText}` : ""}</p>
        {tagPreview.length > 0 ? (
          <div className="mt-3 space-y-2">
            {tagPreview.map((cat) => (
              <div key={cat}>
                <p className="mb-1 text-xs text-muted">{labels[cat] ?? cat}</p>
                <div className="flex flex-wrap gap-1.5">
                  {photo.tags[cat].slice(0, 4).map((tag) => <span key={tag} className="border border-line bg-[#fffaf0] px-2 py-0.5 text-xs">{tag}</span>)}
                </div>
              </div>
            ))}
          </div>
        ) : null}
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onDelete} aria-label="删除作品" className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 border border-line px-3 text-xs text-muted transition hover:border-accent hover:text-accent">
            <Trash2 className="h-4 w-4" />删除
          </button>
        </div>
      </div>
    </article>
  );
}

// --- Delete confirmation (native dialog; bottom-sheet styling on mobile via CSS) ---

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

// --- Add view ---

type TagState = { auto: TagSet | null; selected: Record<string, Set<string>>; token: string | null };
type TagAction =
  | { type: "SET_AUTO"; tags: TagSet; token: string }
  | { type: "TOGGLE"; category: string; label: string }
  | { type: "RESET" };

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

  function emptySelected(keys: string[]): Record<string, Set<string>> {
    const out: Record<string, Set<string>> = {};
    keys.forEach((c) => { out[c] = new Set<string>(); });
    return out;
  }

  function tagReducer(state: TagState, action: TagAction): TagState {
    switch (action.type) {
      case "SET_AUTO": {
        const selected = emptySelected(categoryKeys);
        categoryKeys.forEach((cat) => { (action.tags[cat] ?? []).forEach((label) => selected[cat].add(label)); });
        return { auto: action.tags, selected, token: action.token };
      }
      case "TOGGLE": {
        const next = { ...state.selected, [action.category]: new Set(state.selected[action.category] ?? new Set()) };
        if (next[action.category].has(action.label)) next[action.category].delete(action.label);
        else next[action.category].add(action.label);
        return { ...state, selected: next };
      }
      case "RESET":
        return { auto: null, selected: emptySelected(categoryKeys), token: null };
      default:
        return state;
    }
  }

  const [tag, dispatch] = useReducer(tagReducer, { auto: null, selected: {}, token: null });

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

  function chooseImage(next: File | null) {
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
    dispatch({ type: "RESET" });
    setAnalyzeError(null);
    setSubmitError(null);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const dropped = Array.from(event.dataTransfer.files).find((f) => ACCEPTED_TYPES.includes(f.type));
    if (dropped) chooseImage(dropped);
    else setAnalyzeError("拖入的文件不是有效的 JPEG、PNG 或 WebP 图片。");
  }

  async function analyze() {
    if (!file) { setAnalyzeError("请先选择一张图片。"); return; }
    setAnalyzing(true); setAnalyzeError(null);
    try {
      const result: AnalyzeResponse = await analyzePhoto(file);
      dispatch({ type: "SET_AUTO", tags: result.tags, token: result.token });
      setTagsOpen(true);
    } catch (cause) {
      setAnalyzeError(cause instanceof Error ? cause.message : "分析失败，请确认推理服务已启动。");
    } finally {
      setAnalyzing(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return setSubmitError("请先选择一张图片。");
    if (!title.trim() || !photographer.trim() || !description.trim()) return setSubmitError("标题、摄影师和描述为必填项。");
    if (!tag.token) return setSubmitError("请先点击「开始分析」生成标签。");
    setSubmitting(true); setSubmitError(null);
    try {
      const manualTags: Record<string, string[]> = {};
      categoryKeys.forEach((cat) => {
        const labels = Array.from(tag.selected[cat] ?? new Set());
        if (labels.length) manualTags[cat] = labels;
      });
      const metadata: PhotoMetadataRequest = {
        title: title.trim(), photographer: photographer.trim(), description: description.trim(),
        yearText: yearText.trim() || undefined, sourceUrl: sourceUrl.trim() || undefined,
        copyrightStatus: copyrightStatus.trim() || undefined, manualTags, analysisToken: tag.token,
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
          {/* Image upload + preview (click or drag-and-drop) */}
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

          {/* Metadata fields */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="标题" required><input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} placeholder="例如 地下车库" /></Field>
            <Field label="摄影师" required><input value={photographer} onChange={(e) => setPhotographer(e.target.value)} className={inputCls} placeholder="例如 Dorothea Lange" /></Field>
            <Field label="年份"><input value={yearText} onChange={(e) => setYearText(e.target.value)} className={inputCls} placeholder="例如 1936" /></Field>
            <Field label="版权状态"><input value={copyrightStatus} onChange={(e) => setCopyrightStatus(e.target.value)} className={inputCls} placeholder="例如 public-domain" /></Field>
            <Field label="作品来源 URL" full><input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} className={inputCls} placeholder="https://…" /></Field>
            <Field label="描述" required full><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={`${inputCls} resize-none leading-7`} placeholder="一句话描述画面内容，用于生成 caption 与检索向量。" /></Field>
          </div>

          {/* Analyze button */}
          <div className="border-t border-line pt-5">
            <button type="button" onClick={() => void analyze()} disabled={!file || analyzing} className="inline-flex min-h-11 items-center gap-2 border border-ink px-4 text-sm font-medium transition hover:bg-ink hover:text-paper disabled:opacity-50">
              {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <SparklesSmall />} {analyzing ? "正在分析图片特征…（可能需要 1–3 分钟）" : tag.auto ? "重新分析图片" : "开始分析"}
            </button>
            {analyzeError ? <p className="mt-3 text-sm text-accent">{analyzeError}</p> : null}
            {tag.auto ? <p className="mt-3 text-xs text-muted">CLIP 已自动打标，可在下方增删标签。保存时将复用本次分析结果，无需再次推理。</p> : null}
          </div>

          {/* Tag editor (collapsible) */}
          {(() => {
            const auto = tag.auto;
            if (!auto) return null;
            if (taxonomyError) return <div className="border-t border-line pt-5 text-sm text-accent">标签分类加载失败：{taxonomyError}</div>;
            if (!taxonomyLoaded) return <div className="border-t border-line pt-5 text-sm text-muted">正在加载标签分类…</div>;
            return (
              <div className="border-t border-line pt-5">
                <button type="button" onClick={() => setTagsOpen((v) => !v)} className="flex w-full items-center justify-between text-sm font-medium">
                  <span>编辑标签（{categoryKeys.filter((c) => (tag.selected[c]?.size ?? 0) > 0).length}/{categoryKeys.length} 类已选）</span>
                  {tagsOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
                {tagsOpen ? (
                  <div className="mt-4 space-y-4">
                    {categories.map((catDef) => (
                      <CategoryEditor
                        key={catDef.key}
                        tagList={catDef.tags}
                        displayLabel={catDef.label}
                        selected={tag.selected[catDef.key] ?? new Set<string>()}
                        autoSet={auto[catDef.key] ?? []}
                        onToggle={(label) => dispatch({ type: "TOGGLE", category: catDef.key, label })}
                      />
                    ))}
                  </div>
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

function CategoryEditor({ tagList, displayLabel, selected, autoSet, onToggle }: {
  tagList: string[]; displayLabel: string; selected: Set<string>; autoSet: string[]; onToggle: (label: string) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-medium text-muted">{displayLabel}</p>
      <div className="flex flex-wrap gap-1.5">
        {tagList.map((label) => {
          const on = selected.has(label);
          const auto = autoSet.includes(label);
          return (
            <button type="button" key={label} onClick={() => onToggle(label)}
              className={`px-2.5 py-1 text-xs transition ${on ? "bg-ink text-paper" : "border border-line text-muted hover:border-accent hover:text-accent"}`}>
              {label}{auto && !on ? " ·自动" : ""}
            </button>
          );
        })}
      </div>
    </div>
  );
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

function SparklesSmall() {
  return <span className="text-xs">✦</span>;
}
