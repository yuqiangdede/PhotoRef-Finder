"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { TaxonomyCategory } from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8080";

type TaxonomyContextValue = {
  categories: TaxonomyCategory[];
  /** category key -> Chinese display label */
  labels: Record<string, string>;
  /** category key -> controlled tag list */
  tagMap: Record<string, string[]>;
  loaded: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

const TaxonomyContext = createContext<TaxonomyContextValue>({
  categories: [],
  labels: {},
  tagMap: {},
  loaded: false,
  error: null,
  reload: async () => {},
});

export function TaxonomyProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<TaxonomyContextValue>({
    categories: [],
    labels: {},
    tagMap: {},
    loaded: false,
    error: null,
    reload: async () => {},
  });

  const load = useCallback(async () => {
    // The taxonomy endpoint only returns the shared core vocabulary from config/taxonomy.yml.
    // Photo-scoped custom labels are loaded from each saved photo record, not from this provider.
    const res = await fetch(`${API_BASE_URL}/api/v1/taxonomy`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { categories: TaxonomyCategory[] };
    const labels: Record<string, string> = {};
    const tagMap: Record<string, string[]> = {};
    for (const cat of data.categories) {
      labels[cat.key] = cat.label;
      tagMap[cat.key] = cat.tags;
    }
    setValue((curr) => ({ ...curr, categories: data.categories, labels, tagMap, loaded: true, error: null }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadOnce = async () => {
      try {
        await load();
      } catch (err: unknown) {
        if (cancelled) return;
        setValue((curr) => ({
          ...curr,
          categories: [],
          labels: {},
          tagMap: {},
          loaded: true,
          error: err instanceof Error ? err.message : "无法加载标签分类",
        }));
      }
    };
    void loadOnce();
    return () => { cancelled = true; };
  }, [load]);

  return <TaxonomyContext.Provider value={{ ...value, reload: load }}>{children}</TaxonomyContext.Provider>;
}

export function useTaxonomy(): TaxonomyContextValue {
  return useContext(TaxonomyContext);
}
