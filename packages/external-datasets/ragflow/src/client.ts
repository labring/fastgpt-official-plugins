import {
  defineSecretSchema,
  type ExternalDatasetChunkType,
  type ExternalDatasetDownloadDocumentInputType,
  type ExternalDatasetDownloadDocumentResultType,
  type ExternalDatasetGetChunkInputType,
  type ExternalDatasetGetChunkResultType,
  type ExternalDatasetGetDocumentInputType,
  type ExternalDatasetGetDocumentResultType,
  type ExternalDatasetListDatasetsInputType,
  type ExternalDatasetListDatasetsResultType,
  type ExternalDatasetSearchInputType,
  type ExternalDatasetSearchResultType,
  type ExternalDatasetValidateResultType,
  MAX_EXTERNAL_DATASET_DOWNLOAD_FILE_BYTES,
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

const parseFilenameFromDisposition = (
  header: string | null,
): string | undefined => {
  if (!header) return undefined;
  const starMatch = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (starMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].trim()).trim();
      if (decoded) return decoded.slice(0, 255);
    } catch {
      // ignore malformed percent-encoding
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";]+)"?/i);
  const name = plainMatch?.[1]?.trim();
  return name ? name.slice(0, 255) : undefined;
};

async function readBoundedBinary(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel();
    throw new Error(`File exceeds maximum allowed size (${maxBytes} bytes)`);
  }

  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`File exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          `File exceeds maximum allowed size (${maxBytes} bytes)`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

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

type RagFlowSingleChunkData = {
  chunk?: {
    id?: string;
    content?: string;
    document_id?: string;
    important_keywords?: string[];
  };
  chunks?: Array<{
    id?: string;
    content?: string;
    document_id?: string;
    important_keywords?: string[];
  }>;
  doc?: {
    id?: string;
    name?: string;
  };
};

const isRagFlowDirectChunkRouteUnsupported = (envelope: {
  code?: number;
  message?: string;
}): boolean => {
  if (envelope.code === 404 || envelope.code === 405) return true;
  if (envelope.code !== 100) return false;
  const msg = envelope.message ?? "";
  return (
    /MethodNotAllowed|Method\s+Not\s+Allowed|The\s+method\s+is\s+not\s+allowed/i.test(
      msg,
    ) ||
    /(?:NotFound|\b404\s+Not\s+Found\b|The\s+requested\s+URL\s+was\s+not\s+found)/i.test(
      msg,
    )
  );
};

export async function getRagFlowChunk(
  input: ExternalDatasetGetChunkInputType,
  secrets: RagFlowSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetChunkResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for RAGFlow chunk lookup");
  }
  if (!input.documentId) {
    throw new Error("documentId is required for RAGFlow chunk lookup");
  }

  const encodedDatasetId = encodeURIComponent(remoteDatasetId);
  const encodedDocumentId = encodeURIComponent(input.documentId);
  const encodedChunkId = encodeURIComponent(input.chunkId);
  const apiRoot = normalizeApiRoot(secrets.baseUrl);

  const fetchFallbackByFilter = async () => {
    // 兼容旧版 RAGFlow（如 0.20.5）：单块路由不可用时回退到列表过滤查询 `?id=<chunkId>`
    const query = new URLSearchParams({
      id: input.chunkId,
      page: "1",
      page_size: "1",
    });
    return requestRagFlow<RagFlowSingleChunkData>(
      secrets,
      `/datasets/${encodedDatasetId}/documents/${encodedDocumentId}/chunks?${query.toString()}`,
      { method: "GET" },
    );
  };

  let data: RagFlowSingleChunkData | undefined;
  const directRes = await fetch(
    `${apiRoot}/datasets/${encodedDatasetId}/documents/${encodedDocumentId}/chunks/${encodedChunkId}`,
    {
      method: "GET",
      signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${secrets.apiKey}`,
        "Content-Type": "application/json",
      },
    },
  );

  if (directRes.status === 404 || directRes.status === 405) {
    await directRes.body?.cancel();
    data = await fetchFallbackByFilter();
  } else if (!directRes.ok) {
    const errText = await directRes.text().catch(() => "");
    throw new Error(
      `RAGFlow API request failed (${directRes.status}): ${errText.slice(0, 300) || directRes.statusText}`,
    );
  } else {
    const envelope = (await directRes.json()) as {
      code?: number;
      message?: string;
      data?: RagFlowSingleChunkData;
    };
    if (envelope.code === 0) {
      data = envelope.data;
    } else if (isRagFlowDirectChunkRouteUnsupported(envelope)) {
      data = await fetchFallbackByFilter();
    } else {
      throw new Error(
        `RAGFlow API error (code=${envelope.code}): ${envelope.message || "Unknown error"}`,
      );
    }
  }

  const directChunk =
    data?.chunk && (!data.chunk.id || data.chunk.id === input.chunkId)
      ? data.chunk
      : undefined;
  const fallbackChunk = data?.chunks?.find((item) => item.id === input.chunkId);
  const matched = directChunk ?? fallbackChunk;
  const content = matched?.content?.trim();
  if (!content) {
    throw new Error("RAGFlow chunk not found (404)");
  }

  return {
    chunkId: matched?.id || input.chunkId,
    documentId: matched?.document_id || input.documentId,
    content,
    ...(data?.doc?.name ? { sourceName: data.doc.name } : {}),
    ...(matched?.important_keywords?.length
      ? { metadata: { importantKeywords: matched.important_keywords } }
      : {}),
  };
}

export async function downloadRagFlowDocument(
  input: ExternalDatasetDownloadDocumentInputType,
  secrets: RagFlowSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetDownloadDocumentResultType> {
  if (!remoteDatasetId) {
    throw new Error(
      "remoteDatasetId is required for RAGFlow document download",
    );
  }

  const url = `${normalizeApiRoot(secrets.baseUrl)}/datasets/${encodeURIComponent(remoteDatasetId)}/documents/${encodeURIComponent(input.documentId)}`;
  const response = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${secrets.apiKey}`,
    },
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `RAGFlow API request failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  const contentDisposition = response.headers.get("content-disposition");
  // 先在有界内存上限内读取响应体，避免超大 .json 文件在检查大小前耗尽内存。
  const buffer = await readBoundedBinary(
    response,
    MAX_EXTERNAL_DATASET_DOWNLOAD_FILE_BYTES,
  );
  if (buffer.byteLength === 0) {
    throw new Error("Downloaded RAGFlow file is empty");
  }

  // RAGFlow 下载接口业务错误会返回 HTTP 200 + application/json 且无 attachment 头。
  if (
    contentType.includes("application/json") &&
    !contentDisposition?.toLowerCase().includes("attachment") &&
    buffer.byteLength <= 64 * 1024
  ) {
    try {
      const envelope = JSON.parse(buffer.toString("utf8")) as {
        code?: number;
        message?: string;
      };
      if (typeof envelope.code === "number" && envelope.code !== 0) {
        throw new Error(
          `RAGFlow API error (code=${envelope.code}): ${envelope.message || "Unknown error"}`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("RAGFlow API error")) {
        throw err;
      }
    }
  }

  const filename = parseFilenameFromDisposition(contentDisposition);
  const rawMime = contentType.split(";")[0]?.trim();

  return {
    documentId: input.documentId,
    ...(filename ? { filename } : {}),
    ...(rawMime ? { mimeType: rawMime.slice(0, 200) } : {}),
    contentBase64: buffer.toString("base64"),
  };
}
