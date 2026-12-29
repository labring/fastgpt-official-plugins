import {
  defineSecretSchema,
  type ExternalDatasetChunkType,
  type ExternalDatasetDocumentChunkType,
  type ExternalDatasetGetChunksInputType,
  type ExternalDatasetGetChunksResultType,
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
    title: { en: "API Base URL", "zh-CN": "API 地址" },
    description: {
      en: "Base URL of the HTTP service following FastGPT external dataset REST contract, e.g. https://kb.example.com/api/v1",
      "zh-CN":
        "遵循 FastGPT 标准外部知识库 REST 契约的服务基础地址，例如 https://kb.example.com/api/v1",
    },
    isSecret: false,
  },
  authHeaderName: {
    type: z.string().trim().default("Authorization").optional(),
    title: { en: "Auth Header Name", "zh-CN": "认证请求头名称" },
    description: {
      en: "Header name for authentication (default: Authorization)",
      "zh-CN": "鉴权请求头名称（默认 Authorization）",
    },
    isSecret: false,
  },
  authHeaderValue: {
    type: z.string().optional(),
    title: { en: "Auth Header Value", "zh-CN": "认证请求头值" },
    description: {
      en: "Secret header value, e.g. Bearer your-token",
      "zh-CN": "鉴权请求头值（加密保存），例如 Bearer your-token",
    },
    isSecret: true,
  },
  extraHeadersJson: {
    type: z.string().optional(),
    title: { en: "Extra Headers (JSON)", "zh-CN": "附加请求头（JSON）" },
    description: {
      en: 'Optional JSON object of additional HTTP headers, e.g. {"X-Tenant":"acme"}',
      "zh-CN": '可选，附加 HTTP 请求头 JSON 对象，例如 {"X-Tenant":"acme"}',
    },
    isSecret: false,
  },
});

export const inputSchema = z.object({
  query: z.string().min(1),
  topK: z.number().int().positive().max(200).optional(),
  maxTokens: z.number().int().positive().optional(),
  scoreThreshold: z.number().min(0).max(1).optional(),
  filter: z.record(z.string(), z.unknown()).optional(),
  imageUrls: z.array(z.string().url()).optional(),
});

export type CustomHttpSecrets = z.output<typeof secretSchema>;

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const MAX_DOCUMENT_TEXT_LENGTH = 2 * 1024 * 1024;

const normalizeBaseUrl = (baseUrl: string) => baseUrl.replace(/\/+$/, "");

const isSafeHttpUrl = (value: unknown): value is string =>
  typeof value === "string" &&
  /^https?:\/\//i.test(value.trim()) &&
  URL.canParse(value.trim());

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function buildHeaders(
  secrets: CustomHttpSecrets,
  includeJsonContentType = true,
): Record<string, string> {
  const headers: Record<string, string> = includeJsonContentType
    ? { "Content-Type": "application/json" }
    : {};
  if (secrets.extraHeadersJson?.trim()) {
    const parsed = JSON.parse(secrets.extraHeadersJson) as unknown;
    if (!isPlainObject(parsed)) {
      throw new Error("extraHeadersJson must be a valid JSON object");
    }
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === "string") {
        headers[key] = val;
      }
    }
  }
  const authHeaderName = secrets.authHeaderName?.trim() || "Authorization";
  if (secrets.authHeaderValue) {
    headers[authHeaderName] = secrets.authHeaderValue;
  }
  return headers;
}

async function requestCustomHttpJson<T>(
  secrets: CustomHttpSecrets,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const isPostOrWrite =
    typeof init.method === "string" &&
    init.method.toUpperCase() !== "GET" &&
    init.method.toUpperCase() !== "HEAD";
  const url = `${normalizeBaseUrl(secrets.baseUrl)}${path}`;
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
    headers: {
      ...buildHeaders(secrets, isPostOrWrite),
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Custom HTTP dataset request failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`,
    );
  }

  return (await response.json()) as T;
}

export async function validateCustomHttp(
  secrets: CustomHttpSecrets,
): Promise<ExternalDatasetValidateResultType> {
  try {
    const raw = await requestCustomHttpJson<{ datasets?: unknown }>(
      secrets,
      "/datasets?page=1&pageSize=1",
      { method: "GET" },
    );
    if (!Array.isArray(raw?.datasets)) {
      return {
        ok: false,
        message: "Response JSON must contain a datasets array",
      };
    }
    return {
      ok: true,
      message: "Connected to Custom HTTP Knowledge Base API",
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : "Failed to connect to Custom HTTP endpoint",
    };
  }
}

export async function listCustomHttpDatasets(
  input: ExternalDatasetListDatasetsInputType,
  secrets: CustomHttpSecrets,
): Promise<ExternalDatasetListDatasetsResultType> {
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (input.keyword) {
    query.set("keyword", input.keyword);
  }

  const raw = await requestCustomHttpJson<{
    datasets?: Array<{
      id?: unknown;
      name?: unknown;
      description?: unknown;
    }>;
    hasMore?: unknown;
  }>(secrets, `/datasets?${query.toString()}`, { method: "GET" });

  if (!Array.isArray(raw?.datasets)) {
    throw new Error(
      "Invalid Custom HTTP datasets response: missing datasets array",
    );
  }

  const datasets = raw.datasets
    .map((item) => {
      const id = typeof item?.id === "string" ? item.id.trim() : "";
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      if (!id || !name) return null;
      const description =
        typeof item.description === "string" && item.description.trim()
          ? item.description.trim()
          : undefined;
      return {
        id,
        name,
        ...(description ? { description } : {}),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    datasets,
    hasMore:
      typeof raw.hasMore === "boolean"
        ? raw.hasMore
        : datasets.length >= pageSize,
  };
}

export async function searchCustomHttp(
  input: ExternalDatasetSearchInputType,
  secrets: CustomHttpSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetSearchResultType> {
  if (!remoteDatasetId?.trim()) {
    throw new Error(
      "remoteDatasetId is required for Custom HTTP dataset retrieval",
    );
  }

  const raw = await requestCustomHttpJson<{
    chunks?: Array<Record<string, unknown>>;
    requestId?: string;
  }>(secrets, `/datasets/${encodeURIComponent(remoteDatasetId)}/search`, {
    method: "POST",
    body: JSON.stringify(input),
  });

  if (!Array.isArray(raw?.chunks)) {
    throw new Error(
      "Invalid Custom HTTP dataset response: missing chunks array",
    );
  }

  const chunks: ExternalDatasetChunkType[] = [];
  for (const item of raw.chunks) {
    const content =
      typeof item?.content === "string" ? item.content.trim() : "";
    if (!content) continue;

    const limits = isPlainObject(item.capabilities) ? item.capabilities : {};
    chunks.push({
      ...(limits.getChunks === false || limits.getDocument === false
        ? {
            capabilities: {
              ...(limits.getChunks === false ? { getChunks: false } : {}),
              ...(limits.getDocument === false ? { getDocument: false } : {}),
            },
          }
        : {}),
      ...(typeof item.id === "string" && item.id.trim()
        ? { id: item.id.trim() }
        : {}),
      ...(typeof item.documentId === "string" && item.documentId.trim()
        ? { documentId: item.documentId.trim() }
        : {}),
      content,
      ...(typeof item.title === "string" && item.title.trim()
        ? { title: item.title.trim() }
        : {}),
      ...(typeof item.sourceName === "string" && item.sourceName.trim()
        ? { sourceName: item.sourceName.trim() }
        : {}),
      ...(isSafeHttpUrl(item.sourceUrl)
        ? { sourceUrl: item.sourceUrl.trim() }
        : {}),
      ...(typeof item.score === "number" && Number.isFinite(item.score)
        ? { score: item.score }
        : {}),
      ...(typeof item.chunkIndex === "number" &&
      Number.isInteger(item.chunkIndex)
        ? { chunkIndex: item.chunkIndex }
        : {}),
      ...(isPlainObject(item.metadata) ? { metadata: item.metadata } : {}),
    });
  }

  return {
    chunks,
    ...(typeof raw.requestId === "string" ? { requestId: raw.requestId } : {}),
  };
}

export async function getCustomHttpDocument(
  input: ExternalDatasetGetDocumentInputType,
  secrets: CustomHttpSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetDocumentResultType> {
  if (!remoteDatasetId?.trim()) {
    throw new Error(
      "remoteDatasetId is required for Custom HTTP document preview",
    );
  }

  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (input.chunkId) {
    query.set("chunkId", input.chunkId);
  }
  if (typeof input.chunkIndex === "number") {
    query.set("chunkIndex", String(input.chunkIndex));
  }

  const raw = await requestCustomHttpJson<Record<string, unknown>>(
    secrets,
    `/datasets/${encodeURIComponent(remoteDatasetId)}/documents/${encodeURIComponent(input.documentId)}?${query.toString()}`,
    { method: "GET" },
  );

  const returnedDocumentId =
    typeof raw?.documentId === "string" ? raw.documentId.trim() : "";
  if (returnedDocumentId && returnedDocumentId !== input.documentId) {
    throw new Error("Custom HTTP document response returned mismatched id");
  }

  const title =
    typeof raw?.title === "string" && raw.title.trim()
      ? raw.title.trim()
      : undefined;
  const safeSourceUrl = isSafeHttpUrl(raw?.sourceUrl)
    ? raw.sourceUrl.trim()
    : undefined;

  if (raw?.kind === "url") {
    if (!isSafeHttpUrl(raw.url)) {
      throw new Error(
        "Custom HTTP document returned an unsafe or invalid preview URL",
      );
    }
    return {
      kind: "url",
      documentId: input.documentId,
      ...(title ? { title } : {}),
      url: raw.url.trim(),
    };
  }

  if (raw?.kind === "text") {
    if (typeof raw.content !== "string") {
      throw new Error("Invalid Custom HTTP text document: missing content");
    }
    if (raw.content.length > MAX_DOCUMENT_TEXT_LENGTH) {
      throw new Error(
        `Custom HTTP text document exceeds maximum allowed length (${MAX_DOCUMENT_TEXT_LENGTH} chars)`,
      );
    }
    const mimeType =
      raw.mimeType === "text/plain" || raw.mimeType === "text/markdown"
        ? raw.mimeType
        : undefined;
    return {
      kind: "text",
      documentId: input.documentId,
      ...(title ? { title } : {}),
      ...(safeSourceUrl ? { sourceUrl: safeSourceUrl } : {}),
      content: raw.content,
      ...(mimeType ? { mimeType } : {}),
    };
  }

  if (
    (raw?.kind === "chunks" || raw?.kind === undefined) &&
    Array.isArray(raw?.chunks)
  ) {
    const offset = (page - 1) * pageSize;
    const chunks: ExternalDatasetDocumentChunkType[] = [];
    for (const [idx, item] of raw.chunks.entries()) {
      if (!isPlainObject(item)) continue;
      const content =
        typeof item.content === "string" ? item.content.trim() : "";
      if (!content) continue;
      chunks.push({
        ...(typeof item.id === "string" && item.id.trim()
          ? { id: item.id.trim() }
          : {}),
        content,
        chunkIndex:
          typeof item.chunkIndex === "number" &&
          Number.isInteger(item.chunkIndex)
            ? item.chunkIndex
            : offset + idx,
        ...(typeof item.title === "string" && item.title.trim()
          ? { title: item.title.trim() }
          : {}),
        ...(isPlainObject(item.metadata) ? { metadata: item.metadata } : {}),
      });
    }

    const total =
      typeof raw.total === "number" &&
      Number.isInteger(raw.total) &&
      raw.total >= 0
        ? raw.total
        : undefined;
    const resolvedPage =
      typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page > 0
        ? raw.page
        : page;
    const resolvedPageSize =
      typeof raw.pageSize === "number" &&
      Number.isInteger(raw.pageSize) &&
      raw.pageSize > 0
        ? raw.pageSize
        : pageSize;
    const hasMore =
      typeof raw.hasMore === "boolean"
        ? raw.hasMore
        : total !== undefined
          ? resolvedPage * resolvedPageSize < total
          : raw.chunks.length >= resolvedPageSize;

    return {
      kind: "chunks",
      documentId: input.documentId,
      ...(title ? { title } : {}),
      ...(safeSourceUrl ? { sourceUrl: safeSourceUrl } : {}),
      chunks,
      ...(total !== undefined ? { total } : {}),
      page: resolvedPage,
      pageSize: resolvedPageSize,
      hasMore,
    };
  }

  throw new Error("Invalid Custom HTTP document response format");
}

export async function getCustomHttpChunks(
  input: ExternalDatasetGetChunksInputType,
  secrets: CustomHttpSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetChunksResultType> {
  if (!remoteDatasetId?.trim()) {
    throw new Error("remoteDatasetId is required for Custom HTTP chunk lookup");
  }
  const raw = await requestCustomHttpJson<{ items?: unknown }>(
    secrets,
    `/datasets/${encodeURIComponent(remoteDatasetId)}/chunks`,
    { method: "POST", body: JSON.stringify(input) },
  );
  if (!Array.isArray(raw?.items))
    throw new Error("Invalid Custom HTTP chunk response: missing items array");

  // 单条异常不能让 SDK 拒绝整批。缺少定位的行忽略，由宿主按请求身份判定缺项。
  const items: ExternalDatasetGetChunksResultType["items"] = [];
  for (const item of raw.items) {
    if (
      !isPlainObject(item) ||
      typeof item.chunkId !== "string" ||
      !item.chunkId ||
      (item.documentId !== undefined &&
        (typeof item.documentId !== "string" || !item.documentId))
    )
      continue;
    const ref = {
      chunkId: item.chunkId,
      ...(item.documentId ? { documentId: item.documentId } : {}),
    };
    if (
      item.status === "ok" &&
      typeof item.content === "string" &&
      item.content.trim()
    ) {
      items.push({ ...ref, status: "ok", content: item.content });
    } else {
      items.push({
        ...ref,
        status: item.status === "not_found" ? "not_found" : "error",
      });
    }
  }
  return { items };
}
