export type TagCategory = string;

export type TagSet = Record<string, string[]>;

export type Analysis = {
  summary: string;
  tags: TagSet;
};

export type Recommendation = {
  id: string;
  title: string;
  photographer: string;
  yearText?: string | null;
  sourceUrl?: string | null;
  copyrightStatus?: string | null;
  imageUrl: string;
  score: number;
  scores: Record<string, number>;
  reason: string;
  borrowPoints: string[];
  tags: TagSet;
  matchedTags: TagSet;
};

export type RecommendResponse = {
  queryAnalysis: Analysis;
  results: Recommendation[];
};

// --- Manage-page types ---

/** Item returned by GET /api/v1/photos (manage list view). Mirrors backend PhotoListItem. */
export type PhotoListItem = {
  id: string;
  title: string;
  photographer: string;
  yearText: string | null;
  sourceUrl: string | null;
  copyrightStatus: string | null;
  imageUrl: string;
  createdAt: string;
  tags: TagSet;
};

/** Response of POST /api/v1/photos/analyze. `token` reuses the CLIP result in the subsequent POST. */
export type AnalyzeResponse = {
  /** Same flat category -> labels structure used by the search/list APIs. */
  tags: TagSet;
  modelId: string;
  token: string;
};

/** Body of the metadata JSON part in POST /api/v1/photos. Mirrors backend PhotoMetadataRequest. */
export type PhotoMetadataRequest = {
  title: string;
  photographer: string;
  description: string;
  yearText?: string;
  sourceUrl?: string;
  copyrightStatus?: string;
  /** Photo-scoped manual labels. They are saved with the photo but do not mutate config/taxonomy.yml. */
  manualTags: Partial<Record<string, string[]>>;
  analysisToken?: string;
};

export type PhotoTagsUpdateRequest = {
  tags: TagSet;
};

// --- Taxonomy types ---

/** Category returned by GET /api/v1/taxonomy. Source of truth is config/taxonomy.yml at the repo root. */
export type TaxonomyCategory = {
  key: string;
  label: string;
  tags: string[];
};

export type TaxonomyResponse = {
  categories: TaxonomyCategory[];
};
