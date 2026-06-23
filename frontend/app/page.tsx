"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, ImagePlus, Loader2, Search, Sparkles, Type } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";

import { searchByImage, searchByText } from "@/lib/api";
import type { Analysis, Recommendation, RecommendResponse, TagSet } from "@/lib/types";
import { useTaxonomy } from "@/lib/taxonomy";

const examples = ["昏暗的地下车场，一个人站在远处，冷酷、压迫、低饱和", "雨夜街头，一个人撑伞", "海边沙滩上的大面积留白", "地铁口，人群流动，主体静止"];
const RESULT_VIEW_STORAGE_KEY = "photoref.results.viewMode";
type ResultViewMode = "detail" | "compact";

export default function Home() {
  const [mode, setMode] = useState<"text" | "image">("text");
  const [imageMode, setImageMode] = useState<"reference" | "visual">("reference");
  const [text, setText] = useState(examples[0]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [data, setData] = useState<RecommendResponse | null>(null);
  const [resultViewMode, setResultViewMode] = useState<ResultViewMode>("detail");
  const [viewModeReady, setViewModeReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(RESULT_VIEW_STORAGE_KEY);
      if (stored === "detail" || stored === "compact") setResultViewMode(stored);
    } finally {
      setViewModeReady(true);
    }
  }, []);
  useEffect(() => {
    if (!viewModeReady) return;
    window.localStorage.setItem(RESULT_VIEW_STORAGE_KEY, resultViewMode);
  }, [resultViewMode, viewModeReady]);

  function chooseImage(next: File | null) {
    setFile(next);
    setPreview(next ? URL.createObjectURL(next) : null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "text" && !text.trim()) return setError("请输入摄影场景描述。");
    if (mode === "image" && !file) return setError("请选择一张待分析图片。");
    setLoading(true); setError(null);
    try { setData(mode === "text" ? await searchByText(text.trim()) : await searchByImage(file!, imageMode)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "服务暂时不可用。"); }
    finally { setLoading(false); }
  }

  return (
    <main className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line/80 px-5 py-4 sm:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><p className="text-xs uppercase tracking-[0.28em] text-muted">PhotoRef Finder</p><h1 className="mt-2 text-2xl font-semibold sm:text-4xl">经典摄影参考检索库</h1></div>
          <div className="flex items-center gap-4"><p className="hidden max-w-xl text-sm leading-6 text-muted sm:block">从文字或照片出发，在本地经典作品库中寻找构图、光影、情绪和空间关系相近的参考。</p><Link href="/manage" className="shrink-0 border border-line px-3 py-2 text-xs transition hover:border-accent hover:text-accent">管理作品库</Link></div>
        </div>
      </header>

      <section className="grid min-h-[calc(100vh-89px)] grid-cols-1 lg:grid-cols-[430px_minmax(0,1fr)]">
        <aside className="border-b border-line/80 px-5 py-6 sm:px-8 lg:border-b-0 lg:border-r">
          <div className="grid grid-cols-2 border border-line p-1" role="tablist" aria-label="检索方式">
            <ModeButton active={mode === "text"} onClick={() => setMode("text")} icon={<Type className="h-4 w-4" />} label="文字找参考" />
            <ModeButton active={mode === "image"} onClick={() => setMode("image")} icon={<ImagePlus className="h-4 w-4" />} label="照片找参考" />
          </div>

          <form onSubmit={submit} className="mt-6 space-y-5">
            {mode === "text" ? (
              <><label htmlFor="scene" className="block text-sm font-medium">摄影场景描述</label><textarea id="scene" value={text} onChange={(event) => setText(event.target.value)} rows={6} className="min-h-40 w-full resize-none border border-line bg-[#fffaf0] p-4 leading-7 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20" /></>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 border border-line p-1" role="tablist" aria-label="图片检索模式">
                  <ModeButton active={imageMode === "reference"} onClick={() => setImageMode("reference")} icon={<Sparkles className="h-4 w-4" />} label="找摄影参考" />
                  <ModeButton active={imageMode === "visual"} onClick={() => setImageMode("visual")} icon={<ImagePlus className="h-4 w-4" />} label="找相似画面" />
                </div>
                <label className="block cursor-pointer border border-dashed border-line bg-[#fffaf0] p-4 transition hover:border-accent">
                  <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseImage(event.target.files?.[0] ?? null)} />
                  {preview ? <span className="relative block aspect-[4/3] overflow-hidden"><Image src={preview} alt="待检索图片预览" fill className="object-contain" unoptimized /></span> : <span className="flex min-h-48 flex-col items-center justify-center gap-3 text-sm text-muted"><ImagePlus className="h-8 w-8" />选择 JPEG、PNG 或 WebP 图片</span>}
                  {file ? <span className="mt-3 block truncate text-xs text-muted">{file.name}</span> : null}
                </label>
              </div>
            )}
            <button type="submit" disabled={loading} className="inline-flex min-h-11 w-full items-center justify-center gap-2 bg-ink px-4 text-sm font-medium text-paper transition hover:bg-accent disabled:opacity-60">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{loading ? "正在分析" : "查找经典参考"}
            </button>
          </form>

          {mode === "text" ? <div className="mt-7 flex flex-wrap gap-2">{examples.map((example) => <button type="button" key={example} onClick={() => setText(example)} className="border border-line px-3 py-2 text-left text-xs leading-5 transition hover:border-accent hover:text-accent">{example}</button>)}</div> : null}
          {error ? <div className="mt-6 border border-accent/40 bg-[#fffaf0] p-4 text-sm text-accent">{error}</div> : null}
          <AnalysisPanel analysis={data?.queryAnalysis} />
        </aside>

        <section className="px-5 py-6 sm:px-8">
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs uppercase tracking-[0.24em] text-muted">References</p>
              <h2 className="mt-2 text-xl font-semibold">经典作品参考</h2>
            </div>
            <div className="flex flex-col items-start gap-2 sm:items-end">
              <ResultViewToggle mode={resultViewMode} onChange={setResultViewMode} />
              <p className="text-sm text-muted">{data ? `${data.results.length} 个结果` : "等待输入"}</p>
            </div>
          </div>
          {data ? <ResultList results={data.results} mode={resultViewMode} /> : <EmptyState mode={mode} />}
        </section>
      </section>
    </main>
  );
}

function ModeButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`inline-flex min-h-10 items-center justify-center gap-2 text-sm transition ${active ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}>{icon}{label}</button>;
}

function AnalysisPanel({ analysis }: { analysis?: Analysis }) {
  if (!analysis) return <div className="mt-8 border-t border-line pt-6 text-sm leading-7 text-muted">分析结果会显示场景、主体、光线、构图、情绪、风格和空间关系。</div>;
  return <div className="mt-8 border-t border-line pt-6"><div className="flex gap-2"><Sparkles className="mt-1 h-4 w-4 shrink-0 text-accent" /><p className="text-sm leading-7">{analysis.summary}</p></div><TagGroups tags={analysis.tags} /></div>;
}

function TagGroups({ tags }: { tags: TagSet }) {
  const { labels, loaded, error } = useTaxonomy();
  const populated = Object.keys(tags).filter((key) => tags[key]?.length);
  if (error) return <div className="mt-5 text-sm text-accent">标签分类加载失败：{error}</div>;
  if (!loaded) return <div className="mt-5 text-sm text-muted">正在加载标签分类…</div>;
  return <div className="mt-5 space-y-4">{populated.map((key) => <div key={key}><p className="mb-2 text-xs font-medium text-muted">{labels[key] ?? key}</p><div className="flex flex-wrap gap-2">{tags[key].map((tag) => <span key={tag} className="border border-line bg-[#fffaf0] px-2.5 py-1 text-xs">{tag}</span>)}</div></div>)}</div>;
}

function ResultViewToggle({ mode, onChange }: { mode: ResultViewMode; onChange: (mode: ResultViewMode) => void }) {
  return (
    <div className="inline-flex items-center rounded-full border border-line bg-paper p-1 text-xs shadow-sm">
      <button type="button" onClick={() => onChange("detail")} aria-pressed={mode === "detail"} className={`min-h-9 rounded-full px-3 transition ${mode === "detail" ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}>详情模式</button>
      <button type="button" onClick={() => onChange("compact")} aria-pressed={mode === "compact"} className={`min-h-9 rounded-full px-3 transition ${mode === "compact" ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}>紧凑模式</button>
    </div>
  );
}

function ResultList({ results, mode }: { results: Recommendation[]; mode: ResultViewMode }) {
  if (!results.length) return <div className="flex min-h-[360px] items-center justify-center border border-dashed border-line text-sm text-muted">经典库中暂无可匹配的有效作品</div>;
  if (mode === "compact") {
    return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{results.map((result) => <CompactReferenceItem key={result.id} result={result} />)}</div>;
  }
  return <div className="grid grid-cols-1 gap-px overflow-hidden border border-line bg-line xl:grid-cols-2">{results.map((result) => <ReferenceItem key={result.id} result={result} />)}</div>;
}

function CompactReferenceItem({ result }: { result: Recommendation }) {
  return (
    <article className="overflow-hidden border border-line bg-paper transition hover:bg-[#fffaf0]">
      <div className="relative aspect-[4/3] overflow-hidden bg-line"><Image src={result.imageUrl} alt={result.title} fill sizes="(max-width: 640px) 50vw, (max-width: 1280px) 25vw, 20vw" className="object-cover" /></div>
      <div className="p-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold leading-5">{result.title}</h3>
            <p className="mt-0.5 truncate text-xs text-muted">{result.photographer}{result.yearText ? ` · ${result.yearText}` : ""}</p>
          </div>
          <span className="shrink-0 bg-ink px-1.5 py-0.5 text-[11px] text-paper">{Math.round(result.score * 100)}</span>
        </div>
        <p className="mt-2 line-clamp-2 text-xs leading-5 text-muted">{result.reason}</p>
        {result.sourceUrl ? <a href={result.sourceUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline">来源<ArrowUpRight className="h-3 w-3" /></a> : null}
      </div>
    </article>
  );
}

function ReferenceItem({ result }: { result: Recommendation }) {
  const scoreRows = useMemo(() => [["vector", "向量"], ["tags", "标签"], ["photographyLanguage", "摄影语言"]] as const, []);
  return <article className="bg-paper p-4 transition hover:bg-[#fffaf0] sm:p-5"><div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]"><div className="relative aspect-[4/3] overflow-hidden bg-line"><Image src={result.imageUrl} alt={result.title} fill sizes="320px" className="object-cover" /></div><div className="min-w-0"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold leading-6">{result.title}</h3><p className="mt-1 text-sm text-muted">{result.photographer}{result.yearText ? ` · ${result.yearText}` : ""}</p></div><span className="shrink-0 bg-ink px-2 py-1 text-xs text-paper">{Math.round(result.score * 100)}</span></div><p className="mt-3 text-sm leading-6">{result.reason}</p>{result.sourceUrl ? <a href={result.sourceUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">作品来源<ArrowUpRight className="h-3.5 w-3.5" /></a> : null}</div></div><div className="mt-4 grid gap-4 border-t border-line pt-4 md:grid-cols-[minmax(0,1fr)_180px]"><div><p className="mb-2 text-xs font-medium text-muted">可借鉴点</p><ul className="space-y-2 text-sm leading-6">{result.borrowPoints.map((point) => <li key={point}>{point}</li>)}</ul></div><div><p className="mb-2 text-xs font-medium text-muted">分项分数</p><div className="space-y-2">{scoreRows.map(([key, label]) => { const value = result.scores[key] ?? 0; return <div key={key} className="grid grid-cols-[58px_1fr_30px] items-center gap-2 text-xs text-muted"><span>{label}</span><span className="h-1.5 bg-line"><span className="block h-full bg-accent" style={{ width: `${value * 100}%` }} /></span><span className="text-right">{Math.round(value * 100)}</span></div>; })}</div></div></div></article>;
}

function EmptyState({ mode }: { mode: "text" | "image" }) {
  return <div className="flex min-h-[460px] items-center justify-center border border-dashed border-line px-6 text-center"><div className="max-w-sm"><p className="text-lg font-semibold">{mode === "text" ? "描述一个画面开始检索" : "上传一张照片开始检索"}</p><p className="mt-3 text-sm leading-7 text-muted">系统会分析向量语义、标签与摄影语言，再返回最多 10 张经典参考作品。</p></div></div>;
}
