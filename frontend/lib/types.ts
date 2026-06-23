export type TagCategory = string;

export type CategorizedTagSet = Record<string, string[]>;
export type TagSet = CategorizedTagSet;

export type PhotoTagsPayload = {
  categorized: CategorizedTagSet;
  customs: string[];
};

export type Analysis = {
  summary: string;
  tags: CategorizedTagSet;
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
  tags: CategorizedTagSet;
  matchedTags: CategorizedTagSet;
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
  tags: PhotoTagsPayload;
  tagConfirmationStatus: "UNCONFIRMED" | "CONFIRMED";
};

/** Response of POST /api/v1/photos/analyze. `token` reuses the CLIP result in the subsequent POST. */
export type AnalyzeResponse = {
  /** Category -> labels produced by the CLIP/taxonomy analysis. */
  tags: CategorizedTagSet;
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
  /** Categorized controlled labels plus uncategorized photo-scoped custom labels. */
  manualTags: PhotoTagsPayload;
  analysisToken?: string;
  /** True when the user manually adjusted tags in the add flow; defaults to false for auto-only submissions. */
  tagsEdited?: boolean;
};

export type PhotoTagsUpdateRequest = {
  tags: PhotoTagsPayload;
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

export type TaxonomyPromotionRequest = {
  categoryKey: string;
  label: string;
  sourcePhotoId?: string;
};

export type TaxonomyPromotionResponse = {
  categoryKey: string;
  label: string;
  status: "added" | "already_exists";
  reloadedBackend: boolean;
  reloadedInference: boolean;
  inferenceMessage?: string | null;
};

export type DuplicatePhotoEntry = {
  photo: PhotoListItem;
  similarity: number | null;
};

export type DuplicatePhotoGroup = {
  kind: "EXACT" | "NEAR";
  keeper: PhotoListItem;
  duplicates: DuplicatePhotoEntry[];
  similarity: number | null;
};

export type DuplicateCleanupResponse = {
  similarityThreshold: number;
  exactGroupCount: number;
  nearGroupCount: number;
  plannedDeleteCount: number;
  deletedCount: number;
  groups: DuplicatePhotoGroup[];
};
