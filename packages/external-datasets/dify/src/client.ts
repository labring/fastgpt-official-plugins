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
      // ignore malformed percent-encoding and fall back to plain filename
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

type DifySingleSegmentResponse = {
  data?: {
    id?: string;
    document_id?: string;
    position?: number;
    content?: string;
    answer?: string | null;
    keywords?: string[];
  };
};

export async function getDifyChunk(
  input: ExternalDatasetGetChunkInputType,
  secrets: DifySecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetChunkResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for Dify chunk lookup");
  }
  if (!input.documentId) {
    throw new Error("documentId is required for Dify chunk lookup");
  }

  const res = await requestDify<DifySingleSegmentResponse>(
    secrets,
    `/datasets/${encodeURIComponent(remoteDatasetId)}/documents/${encodeURIComponent(input.documentId)}/segments/${encodeURIComponent(input.chunkId)}`,
    { method: "GET" },
  );

  const seg = res.data;
  const rawContent = seg?.content?.trim();
  if (!rawContent) {
    throw new Error("Dify chunk not found (404)");
  }
  const rawAnswer = seg?.answer?.trim();
  const content = rawAnswer ? `${rawContent}\n\n${rawAnswer}` : rawContent;

  return {
    chunkId: seg?.id || input.chunkId,
    documentId: seg?.document_id || input.documentId,
    content,
    ...(typeof seg?.position === "number" ? { chunkIndex: seg.position } : {}),
    ...(seg?.keywords?.length ? { metadata: { keywords: seg.keywords } } : {}),
  };
}

export async function downloadDifyDocument(
  input: ExternalDatasetDownloadDocumentInputType,
  secrets: DifySecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetDownloadDocumentResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for Dify document download");
  }

  const baseUrl = normalizeBaseUrl(secrets.baseUrl);
  const encodedDatasetId = encodeURIComponent(remoteDatasetId);
  const encodedDocumentId = encodeURIComponent(input.documentId);

  let downloadUrl: string | undefined;
  let fallbackName: string | undefined;
  let fallbackMimeType: string | undefined;

  const primaryRes = await fetch(
    `${baseUrl}/datasets/${encodedDatasetId}/documents/${encodedDocumentId}/download`,
    {
      method: "GET",
      signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${secrets.apiKey}`,
      },
    },
  );

  if (primaryRes.ok) {
    const payload = (await primaryRes.json()) as {
      url?: string;
      download_url?: string;
      name?: string;
      mime_type?: string;
    };
    downloadUrl = payload.url ?? payload.download_url;
    fallbackName = payload.name;
    fallbackMimeType = payload.mime_type;
  } else if (primaryRes.status === 404 || primaryRes.status === 405) {
    await primaryRes.body?.cancel();
    const legacyRes = await fetch(
      `${baseUrl}/datasets/${encodedDatasetId}/documents/${encodedDocumentId}/upload-file`,
      {
        method: "GET",
        signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${secrets.apiKey}`,
        },
      },
    );
    if (legacyRes.status === 404 || legacyRes.status === 405) {
      await legacyRes.body?.cancel();
      throw new Error(
        "Dify source file download is unavailable (404): neither /download nor /upload-file is available for this document. Ensure the document was created by file upload and your Dify instance supports Knowledge Base file download (verified on Dify 1.13.3+; unavailable on 1.9.2).",
      );
    }
    if (!legacyRes.ok) {
      const errText = await legacyRes.text().catch(() => "");
      throw new Error(
        `Dify API request failed (${legacyRes.status}): ${errText.slice(0, 300) || legacyRes.statusText}`,
      );
    }
    const payload = (await legacyRes.json()) as {
      download_url?: string;
      url?: string;
      name?: string;
      mime_type?: string;
    };
    downloadUrl = payload.download_url ?? payload.url;
    fallbackName = payload.name;
    fallbackMimeType = payload.mime_type;
  } else {
    const errText = await primaryRes.text().catch(() => "");
    throw new Error(
      `Dify API request failed (${primaryRes.status}): ${errText.slice(0, 300) || primaryRes.statusText}`,
    );
  }

  if (!downloadUrl?.trim()) {
    throw new Error(
      "Dify document does not provide a downloadable source file",
    );
  }

  const baseOriginUrl = new URL(baseUrl);
  const resolvedUrl = new URL(downloadUrl.trim(), baseOriginUrl);
  if (resolvedUrl.protocol !== "http:" && resolvedUrl.protocol !== "https:") {
    throw new Error("Dify returned an unsupported download URL protocol");
  }

  const fileRes = await fetch(resolvedUrl.toString(), {
    method: "GET",
    signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
    // 仅在同源回源时附带 Bearer 凭证，避免将 API Key 泄漏给第三方对象存储预签名域名。
    ...(resolvedUrl.origin === baseOriginUrl.origin
      ? { headers: { Authorization: `Bearer ${secrets.apiKey}` } }
      : {}),
  });

  if (!fileRes.ok) {
    const errText = await fileRes.text().catch(() => "");
    throw new Error(
      `Failed to download Dify file (${fileRes.status}): ${errText.slice(0, 300) || fileRes.statusText}`,
    );
  }

  const buffer = await readBoundedBinary(
    fileRes,
    MAX_EXTERNAL_DATASET_DOWNLOAD_FILE_BYTES,
  );
  if (buffer.byteLength === 0) {
    throw new Error("Downloaded Dify file is empty");
  }

  const filename =
    parseFilenameFromDisposition(fileRes.headers.get("content-disposition")) ||
    fallbackName?.trim()?.slice(0, 255) ||
    undefined;
  const rawMime =
    fileRes.headers.get("content-type")?.split(";")[0]?.trim() ||
    fallbackMimeType?.trim();

  return {
    documentId: input.documentId,
    ...(filename ? { filename } : {}),
    ...(rawMime ? { mimeType: rawMime.slice(0, 200) } : {}),
    contentBase64: buffer.toString("base64"),
  };
}
