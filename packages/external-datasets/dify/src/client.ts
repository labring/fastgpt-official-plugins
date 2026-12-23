import {
  defineSecretSchema,
  type ExternalDatasetChunkType,
  type ExternalDatasetGetDocumentInputType,
  type ExternalDatasetGetDocumentResultType,
  type ExternalDatasetListDatasetsInputType,
  type ExternalDatasetListDatasetsResultType,
  type ExternalDatasetSearchInputType,
  type ExternalDatasetSearchResultType,
  type ExternalDatasetValidateResultType,
} from "@fastgpt-plugin/sdk-factory";
import z from "zod";

export const secretSchema = defineSecretSchema({
  baseUrl: {
    type: z.string().trim().url().default("https://api.dify.ai/v1"),
    title: { en: "API Base URL", "zh-CN": "API 地址" },
    description: {
      en: "Dify Knowledge Base API base URL, e.g. https://api.dify.ai/v1",
      "zh-CN": "Dify 知识库 API 基础地址，例如 https://api.dify.ai/v1",
    },
    isSecret: false,
  },
  apiKey: {
    type: z.string().trim().min(1),
    title: { en: "Dataset API Key", "zh-CN": "知识库 API Key" },
    description: {
      en: "Dify Knowledge Base API Key (starts with dataset-)",
      "zh-CN": "Dify 知识库专用 API Key（dataset- 开头）",
    },
    isSecret: true,
  },
});

export const inputSchema = z.object({
  query: z.string().min(1),
});

export type DifySecrets = z.output<typeof secretSchema>;

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

const normalizeBaseUrl = (baseUrl: string) => baseUrl.replace(/\/+$/, "");

async function requestDify<T>(
  secrets: DifySecrets,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = `${normalizeBaseUrl(secrets.baseUrl)}${path}`;
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${secrets.apiKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Dify API request failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`,
    );
  }

  return (await response.json()) as T;
}

export async function validateDify(
  secrets: DifySecrets,
): Promise<ExternalDatasetValidateResultType> {
  try {
    const data = await requestDify<{ data?: unknown[] }>(
      secrets,
      "/datasets?page=1&limit=1",
      {
        method: "GET",
      },
    );
    if (!Array.isArray(data?.data)) {
      return { ok: false, message: "Unexpected Dify response format" };
    }
    return { ok: true, message: "Connected to Dify Knowledge Base API" };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Failed to connect to Dify",
    };
  }
}

export async function listDifyDatasets(
  input: ExternalDatasetListDatasetsInputType,
  secrets: DifySecrets,
): Promise<ExternalDatasetListDatasetsResultType> {
  const query = new URLSearchParams();
  query.set("page", String(input.page ?? 1));
  query.set("limit", String(input.pageSize ?? 20));
  if (input.keyword) {
    query.set("keyword", input.keyword);
  }

  const data = await requestDify<{
    data?: Array<{ id: string; name: string; description?: string | null }>;
    has_more?: boolean;
  }>(secrets, `/datasets?${query.toString()}`, { method: "GET" });

  return {
    datasets: (data.data ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
    })),
    ...(typeof data.has_more === "boolean" ? { hasMore: data.has_more } : {}),
  };
}

type DifyRetrieveResponse = {
  records?: Array<{
    score?: number | null;
    segment?: {
      id?: string;
      position?: number;
      document_id?: string;
      content?: string;
      answer?: string | null;
      keywords?: string[];
      document?: {
        id?: string;
        name?: string;
        data_source_type?: string;
      };
    };
  }>;
};

export async function searchDifyDataset(
  input: ExternalDatasetSearchInputType,
  secrets: DifySecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetSearchResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for Dify dataset retrieval");
  }

  // 直接只传 query，完全沿用 Dify 知识库自身保存的检索策略与重排配置
  const data = await requestDify<DifyRetrieveResponse>(
    secrets,
    `/datasets/${encodeURIComponent(remoteDatasetId)}/retrieve`,
    {
      method: "POST",
      body: JSON.stringify({ query: input.query }),
    },
  );

  const chunks: ExternalDatasetChunkType[] = [];
  for (const record of data.records ?? []) {
    const seg = record.segment;
    const rawContent = seg?.content?.trim();
    const rawAnswer = seg?.answer?.trim();
    if (!rawContent) continue;

    const content = rawAnswer ? `${rawContent}\n\n${rawAnswer}` : rawContent;

    const documentId = seg?.document_id ?? seg?.document?.id;

    chunks.push({
      ...(seg?.id ? { id: seg.id } : {}),
      ...(documentId ? { documentId } : {}),
      content,
      ...(seg?.document?.name ? { sourceName: seg.document.name } : {}),
      ...(typeof record.score === "number" && Number.isFinite(record.score)
        ? { score: record.score }
        : {}),
      ...(typeof seg?.position === "number"
        ? { chunkIndex: seg.position }
        : {}),
      metadata: {
        ...(documentId ? { documentId } : {}),
        ...(seg?.keywords?.length ? { keywords: seg.keywords } : {}),
        ...(rawAnswer ? { answer: rawAnswer } : {}),
        ...(seg?.document?.data_source_type
          ? { dataSourceType: seg.document.data_source_type }
          : {}),
      },
    });
  }

  return { chunks };
}

type DifySegmentsResponse = {
  data?: Array<{
    id?: string;
    position?: number;
    content?: string;
    answer?: string | null;
    keywords?: string[];
  }>;
  has_more?: boolean;
  total?: number;
  page?: number;
  limit?: number;
};

export async function getDifyDocument(
  input: ExternalDatasetGetDocumentInputType,
  secrets: DifySecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetDocumentResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for Dify document preview");
  }

  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const query = new URLSearchParams({
    page: String(page),
    limit: String(pageSize),
  });

  const data = await requestDify<DifySegmentsResponse>(
    secrets,
    `/datasets/${encodeURIComponent(remoteDatasetId)}/documents/${encodeURIComponent(input.documentId)}/segments?${query.toString()}`,
    { method: "GET" },
  );

  const chunks = (data.data ?? [])
    .map((seg, idx) => {
      const rawContent = seg.content?.trim();
      if (!rawContent) return null;
      const rawAnswer = seg.answer?.trim();
      const content = rawAnswer ? `${rawContent}\n\n${rawAnswer}` : rawContent;
      return {
        ...(seg.id ? { id: seg.id } : {}),
        content,
        chunkIndex: typeof seg.position === "number" ? seg.position : idx,
        ...(seg.keywords?.length
          ? { metadata: { keywords: seg.keywords } }
          : {}),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    kind: "chunks",
    documentId: input.documentId,
    chunks,
    ...(typeof data.total === "number" ? { total: data.total } : {}),
    page: data.page ?? page,
    pageSize: data.limit ?? pageSize,
    ...(typeof data.has_more === "boolean" ? { hasMore: data.has_more } : {}),
  };
}
