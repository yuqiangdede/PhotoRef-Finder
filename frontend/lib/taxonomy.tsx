"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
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
};

const TaxonomyContext = createContext<TaxonomyContextValue>({
  categories: [],
  labels: {},
  tagMap: {},
  loaded: false,
  error: null,
});

export function TaxonomyProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<TaxonomyContextValue>({
    categories: [],
    labels: {},
    tagMap: {},
    loaded: false,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/v1/taxonomy`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ categories: TaxonomyCategory[] }>;
      })
      .then((data) => {
        if (cancelled) return;
        const labels: Record<string, string> = {};
        const tagMap: Record<string, string[]> = {};
        for (const cat of data.categories) {
          labels[cat.key] = cat.label;
          tagMap[cat.key] = cat.tags;
        }
        setValue({ categories: data.categories, labels, tagMap, loaded: true, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setValue({
          categories: [],
          labels: {},
          tagMap: {},
          loaded: true,
          error: err instanceof Error ? err.message : "无法加载标签分类",
        });
      });
    return () => { cancelled = true; };
  }, []);

  return <TaxonomyContext.Provider value={value}>{children}</TaxonomyContext.Provider>;
}

export function useTaxonomy(): TaxonomyContextValue {
  return useContext(TaxonomyContext);
}
