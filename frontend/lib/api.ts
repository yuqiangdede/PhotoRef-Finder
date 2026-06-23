import type {
  AnalyzeResponse,
  PhotoListItem,
  PhotoMetadataRequest,
  PhotoTagsPayload,
  PhotoTagsUpdateRequest,
  RecommendResponse,
  DuplicateCleanupResponse,
  TaxonomyPromotionRequest,
  TaxonomyPromotionResponse,
} from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8080";

// --- Search (existing) ---

export async function searchByText(text: string): Promise<RecommendResponse> {
  return request<RecommendResponse>("/api/v1/search/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, limit: 10 }),
  }).then((payload) => ({
    ...payload,
    results: payload.results.map((result) => ({
      ...result,
      imageUrl: withBaseUrl(result.imageUrl),
    })),
  }));
}

export async function searchByImage(image: File, mode: "reference" | "visual" = "reference"): Promise<RecommendResponse> {
  const form = new FormData();
  form.append("image", image);
  return request<RecommendResponse>(`/api/v1/search/image?limit=10&mode=${encodeURIComponent(mode)}`, { method: "POST", body: form }).then((payload) => ({
    ...payload,
    results: payload.results.map((result) => ({
      ...result,
      imageUrl: withBaseUrl(result.imageUrl),
    })),
  }));
}

// --- Manage (new) ---

export async function listPhotos(): Promise<PhotoListItem[]> {
  const items = await request<PhotoListItem[]>("/api/v1/photos", { method: "GET" });
  return items.map((item) => ({ ...item, imageUrl: withBaseUrl(item.imageUrl) }));
}

export async function analyzePhoto(image: File): Promise<AnalyzeResponse> {
  const form = new FormData();
  form.append("image", image);
  return request<AnalyzeResponse>("/api/v1/photos/analyze", { method: "POST", body: form });
}

export async function addPhoto(image: File, metadata: PhotoMetadataRequest): Promise<PhotoListItem> {
  const form = new FormData();
  form.append("image", image);
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  const record = await request<PhotoListItem>("/api/v1/photos", { method: "POST", body: form });
  return { ...record, imageUrl: withBaseUrl(record.imageUrl) };
}

export async function updatePhotoTags(photoId: string, tags: PhotoTagsPayload): Promise<PhotoListItem> {
  const body: PhotoTagsUpdateRequest = { tags };
  const record = await request<PhotoListItem>(`/api/v1/photos/${encodeURIComponent(photoId)}/tags`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ...record, imageUrl: withBaseUrl(record.imageUrl) };
}

export async function deletePhoto(photoId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/v1/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(payload?.message ?? `请求失败（${response.status}）`);
  }
}

export async function promoteTaxonomyLabel(requestBody: TaxonomyPromotionRequest): Promise<TaxonomyPromotionResponse> {
  return request<TaxonomyPromotionResponse>("/api/v1/taxonomy/promotions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });
}

export async function previewDuplicateCleanup(): Promise<DuplicateCleanupResponse> {
  return request<DuplicateCleanupResponse>("/api/v1/photos/duplicates/preview", { method: "GET" });
}

export async function cleanupDuplicatePhotos(): Promise<DuplicateCleanupResponse> {
  return request<DuplicateCleanupResponse>("/api/v1/photos/duplicates/cleanup", { method: "POST" });
}

// --- Internal helpers ---

function withBaseUrl(imageUrl: string): string {
  return imageUrl.startsWith("http") ? imageUrl : `${API_BASE_URL}${imageUrl}`;
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(payload?.message ?? `请求失败（${response.status}）`);
  }
  return (await response.json()) as T;
}
