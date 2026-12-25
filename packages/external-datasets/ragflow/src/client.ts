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
    type: z.string().trim().url(),
    title: { en: "RAGFlow Base URL", "zh-CN": "RAGFlow 服务地址" },
    description: {
      en: "RAGFlow server base URL, e.g. http://ragflow.example.com",
      "zh-CN": "RAGFlow 服务基础地址，例如 http://ragflow.example.com",
    },
    isSecret: false,
  },
  apiKey: {
    type: z.string().trim().min(1),
    title: { en: "API Key", "zh-CN": "API Key" },
    description: {
      en: "RAGFlow Bearer API Key",
      "zh-CN": "RAGFlow 平台生成的 API Key",
    },
    isSecret: true,
  },
});

export const inputSchema = z.object({
  query: z.string().min(1),
});

export type RagFlowSecrets = z.output<typeof secretSchema>;

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

const normalizeApiRoot = (baseUrl: string) => {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/api/v1") ? trimmed : `${trimmed}/api/v1`;
};

async function requestRagFlow<T>(
  secrets: RagFlowSecrets,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = `${normalizeApiRoot(secrets.baseUrl)}${path}`;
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
      `RAGFlow API request failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`,
    );
  }

  const envelope = (await response.json()) as {
    code?: number;
    message?: string;
    data?: T;
  };
  if (envelope.code !== 0) {
    throw new Error(
      `RAGFlow API error (code=${envelope.code}): ${envelope.message || "Unknown error"}`,
    );
  }
  return envelope.data as T;
}

export async function validateRagFlow(
  secrets: RagFlowSecrets,
): Promise<ExternalDatasetValidateResultType> {
  try {
    const data = await requestRagFlow<unknown[]>(
      secrets,
      "/datasets?page=1&page_size=1",
      {
        method: "GET",
      },
    );
    if (!Array.isArray(data)) {
      return { ok: false, message: "Unexpected RAGFlow response format" };
    }
    return { ok: true, message: "Connected to RAGFlow API" };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error ? err.message : "Failed to connect to RAGFlow",
    };
  }
}

export async function listRagFlowDatasets(
  input: ExternalDatasetListDatasetsInputType,
  secrets: RagFlowSecrets,
): Promise<ExternalDatasetListDatasetsResultType> {
  const pageSize = input.pageSize ?? 20;
  const query = new URLSearchParams();
  query.set("page", String(input.page ?? 1));
  query.set("page_size", String(pageSize));
  if (input.keyword) {
    query.set("name", input.keyword);
  }

  const data = await requestRagFlow<
    Array<{ id: string; name: string; description?: string | null }>
  >(secrets, `/datasets?${query.toString()}`, { method: "GET" });

  const list = Array.isArray(data) ? data : [];
  return {
    datasets: list.map((item) => ({
      id: item.id,
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
    })),
    hasMore: list.length >= pageSize,
  };
}

type RagFlowRetrievalData = {
  chunks?: Array<{
    id?: string;
    content?: string;
    document_id?: string;
    document_keyword?: string;
    kb_id?: string;
    similarity?: number;
    vector_similarity?: number;
    term_similarity?: number;
    important_keywords?: string[];
  }>;
};

export async function searchRagFlowDataset(
  input: ExternalDatasetSearchInputType,
  secrets: RagFlowSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetSearchResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for RAGFlow retrieval");
  }

  // 检索参数完全沿用 RAGFlow 平台默认配置，仅透传查询词与目标知识库 ID
  const body = {
    question: input.query,
    dataset_ids: [remoteDatasetId],
    page: 1,
  };

  const data = await requestRagFlow<RagFlowRetrievalData>(
    secrets,
    "/retrieval",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );

  const chunks: ExternalDatasetChunkType[] = [];
  for (const item of data?.chunks ?? []) {
    const content = item.content?.trim();
    if (!content) continue;

    chunks.push({
      ...(item.id ? { id: item.id } : {}),
      ...(item.document_id ? { documentId: item.document_id } : {}),
      content,
      ...(item.document_keyword ? { sourceName: item.document_keyword } : {}),
      ...(typeof item.similarity === "number" &&
      Number.isFinite(item.similarity)
        ? { score: item.similarity }
        : {}),
      metadata: {
        ...(item.document_id ? { documentId: item.document_id } : {}),
        ...(item.kb_id ? { kbId: item.kb_id } : {}),
        ...(typeof item.vector_similarity === "number"
          ? { vectorSimilarity: item.vector_similarity }
          : {}),
        ...(typeof item.term_similarity === "number"
          ? { termSimilarity: item.term_similarity }
          : {}),
        ...(item.important_keywords?.length
          ? { importantKeywords: item.important_keywords }
          : {}),
      },
    });
  }

  return { chunks };
}

type RagFlowDocumentChunksData = {
  chunks?: Array<{
    id?: string;
    content?: string;
    important_keywords?: string[];
  }>;
  doc?: {
    id?: string;
    name?: string;
  };
  total?: number;
};

export async function getRagFlowDocument(
  input: ExternalDatasetGetDocumentInputType,
  secrets: RagFlowSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetDocumentResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for RAGFlow document preview");
  }

  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const query = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize),
  });

  const data = await requestRagFlow<RagFlowDocumentChunksData>(
    secrets,
    `/datasets/${encodeURIComponent(remoteDatasetId)}/documents/${encodeURIComponent(input.documentId)}/chunks?${query.toString()}`,
    { method: "GET" },
  );

  const rawChunks = data?.chunks ?? [];
  const offset = (page - 1) * pageSize;
  const chunks = rawChunks
    .map((item, idx) => {
      const content = item.content?.trim();
      if (!content) return null;
      return {
        ...(item.id ? { id: item.id } : {}),
        content,
        chunkIndex: offset + idx,
        ...(item.important_keywords?.length
          ? { metadata: { importantKeywords: item.important_keywords } }
          : {}),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const total = typeof data?.total === "number" ? data.total : undefined;
  const hasMore =
    total !== undefined
      ? page * pageSize < total
      : rawChunks.length >= pageSize;

  return {
    kind: "chunks",
    documentId: input.documentId,
    ...(data?.doc?.name ? { title: data.doc.name } : {}),
    chunks,
    ...(total !== undefined ? { total } : {}),
    page,
    pageSize,
    hasMore,
  };
}
