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
    title: { en: "MaxKB Base URL", "zh-CN": "MaxKB 服务地址" },
    description: {
      en: "MaxKB server base URL, e.g. http://127.0.0.1:8080",
      "zh-CN": "MaxKB 服务基础地址，例如 http://127.0.0.1:8080",
    },
    isSecret: false,
  },
  apiKey: {
    type: z.string().trim().min(1),
    title: { en: "API Key / Token", "zh-CN": "API Key / Token" },
    description: {
      en: "MaxKB v3 Chat User API Key (starts with chat-) or Admin Bearer Token",
      "zh-CN":
        "MaxKB v3 对话用户 API Key（chat- 开头，推荐）或管理员登录 Token",
    },
    isSecret: true,
  },
  apiVersion: {
    type: z.enum(["v2", "v1"]).default("v2"),
    title: { en: "API Version", "zh-CN": "API 版本" },
    description: {
      en: "v2 for MaxKB v2/v3 (auto-detects chat- key vs Admin Token), v1 for legacy MaxKB v1",
      "zh-CN":
        "MaxKB v2/v3 选 v2（自动识别 chat- API Key 与管理员 Token），老版选 v1",
    },
    isSecret: false,
  },
  workspaceId: {
    type: z.string().trim().min(1).default("default").optional(),
    title: { en: "Workspace ID", "zh-CN": "工作空间 ID" },
    description: {
      en: "MaxKB v2/v3 workspace ID (default: default, used with Admin Token)",
      "zh-CN": "MaxKB 工作空间 ID（默认 default，使用管理员 Token 时生效）",
    },
    isSecret: false,
  },
});

export const inputSchema = z.object({
  query: z.string().min(1),
});

export type MaxKBSecrets = z.output<typeof secretSchema>;

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

const normalizeBaseUrl = (baseUrl: string) => baseUrl.replace(/\/+$/, "");

const isChatUserApiKey = (apiKey: string) => apiKey.trim().startsWith("chat-");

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
  const rawName = plainMatch?.[1]?.trim();
  if (!rawName) return undefined;
  // MaxKB FileSerializer uses `filename={urllib.parse.quote(file_name)}` in plain filename=.
  if (/%[0-9a-fA-F]{2}/.test(rawName)) {
    try {
      const decoded = decodeURIComponent(rawName).trim();
      if (decoded) return decoded.slice(0, 255);
    } catch {
      // ignore malformed percent-encoding
    }
  }
  return rawName.slice(0, 255);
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

class MaxKBApiError extends Error {
  readonly httpStatus: number;
  readonly apiCode: number | undefined;
  readonly apiMessage: string | undefined;

  constructor(
    message: string,
    options: {
      httpStatus: number;
      apiCode?: number | undefined;
      apiMessage?: string | undefined;
    },
  ) {
    super(message);
    this.name = "MaxKBApiError";
    this.httpStatus = options.httpStatus;
    this.apiCode = options.apiCode;
    this.apiMessage = options.apiMessage;
  }
}

const isMaxKBMethodNotAllowedError = (err: unknown): boolean => {
  if (!(err instanceof MaxKBApiError)) return false;
  if (err.httpStatus === 405 || err.apiCode === 405) return true;
  if (err.httpStatus === 200 && err.apiCode === 500) {
    const msg = err.apiMessage ?? "";
    return /method\s+["'“”]?[a-z]+["'“”]?\s+not\s+allowed|method\s+not\s+allowed|methodnotallowed|方法\s*["'“”]?[a-z]+["'“”]?\s*不被允许|不允许的请求方法|\b405\b/i.test(
      msg,
    );
  }
  return false;
};

async function requestMaxKBRaw<T>(
  secrets: MaxKBSecrets,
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
    throw new MaxKBApiError(
      `MaxKB API request failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`,
      { httpStatus: response.status, apiMessage: errText },
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const rawText = await response.text();
    const dataPayloads = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0 && line !== "[DONE]");
    const lastJsonPayload = [...dataPayloads].reverse().find((payload) => {
      try {
        JSON.parse(payload);
        return true;
      } catch {
        return false;
      }
    });
    if (!lastJsonPayload) {
      throw new Error(
        `MaxKB SSE response contained no JSON payload: ${rawText.slice(0, 300)}`,
      );
    }
    return JSON.parse(lastJsonPayload) as T;
  }

  return (await response.json()) as T;
}

async function requestMaxKBAdmin<T>(
  secrets: MaxKBSecrets,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const envelope = await requestMaxKBRaw<{
    code?: number;
    message?: string;
    data?: T;
  }>(secrets, path, init);
  if (
    typeof envelope.code === "number" &&
    envelope.code !== 200 &&
    envelope.code !== 0
  ) {
    throw new MaxKBApiError(
      `MaxKB API error (code=${envelope.code}): ${envelope.message || "Unknown error"}`,
      {
        httpStatus: 200,
        apiCode: envelope.code,
        apiMessage: envelope.message,
      },
    );
  }
  return envelope.data as T;
}

type MaxKBV3McpKnowledgeItem = {
  knowledge_id: string;
  name: string;
  desc?: string;
};

async function listMaxKBViaV3ChatKey(
  secrets: MaxKBSecrets,
  keyword?: string,
): Promise<ExternalDatasetListDatasetsResultType> {
  const rpc = await requestMaxKBRaw<{
    result?: {
      structuredContent?: { knowledge?: MaxKBV3McpKnowledgeItem[] };
      content?: Array<{ type?: string; text?: string }>;
      isError?: boolean;
    };
    error?: { code?: number; message?: string };
  }>(secrets, "/chat/api/v3/knowledge_mcp", {
    method: "POST",
    headers: {
      // MaxKB v3.0.0 Streamable HTTP MCP 端点要求显式声明同时接受 JSON 与 SSE，否则返回 HTTP 406
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_knowledge", arguments: {} },
    }),
  });

  if (rpc.error) {
    throw new Error(
      `MaxKB v3 MCP error: ${rpc.error.message || "Unknown error"}`,
    );
  }

  if (rpc.result?.isError) {
    const detail = rpc.result.content
      ?.map((item) => item.text?.trim())
      .filter(Boolean)
      .join("; ");
    throw new Error(`MaxKB v3 MCP tool error: ${detail || "Unknown error"}`);
  }

  let items: MaxKBV3McpKnowledgeItem[] =
    rpc.result?.structuredContent?.knowledge ?? [];
  if (items.length === 0 && rpc.result?.content?.[0]?.text) {
    try {
      const parsed = JSON.parse(rpc.result.content[0].text) as unknown;
      if (Array.isArray(parsed)) {
        items = parsed as MaxKBV3McpKnowledgeItem[];
      }
    } catch {
      // ignore non-JSON text
    }
  }

  const kw = keyword?.trim().toLowerCase();
  const filtered = kw
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(kw) ||
          item.knowledge_id.toLowerCase().includes(kw) ||
          (item.desc ?? "").toLowerCase().includes(kw),
      )
    : items;

  return {
    datasets: filtered.map((item) => ({
      id: item.knowledge_id,
      name: item.name,
      ...(item.desc ? { description: item.desc } : {}),
    })),
    hasMore: false,
  };
}

const getAdminListPath = (
  secrets: MaxKBSecrets,
  input: ExternalDatasetListDatasetsInputType,
) => {
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const qs = new URLSearchParams();
  if (input.keyword) qs.set("name", input.keyword);

  if (secrets.apiVersion === "v1") {
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return `/api/dataset/${page}/${pageSize}${suffix}`;
  }
  const workspaceId = secrets.workspaceId || "default";
  const ws = encodeURIComponent(workspaceId);
  // MaxKB v2/v3 分页接口未传 folder_id 时会按 None 校验报错 "Folder not found"，需显式传 workspaceId 作为根 folder_id
  qs.set("folder_id", workspaceId);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return `/admin/api/workspace/${ws}/knowledge/${page}/${pageSize}${suffix}`;
};

type MaxKBDatasetRecord = {
  id: string;
  name: string;
  desc?: string | null;
  description?: string | null;
};

export async function validateMaxKB(
  secrets: MaxKBSecrets,
): Promise<ExternalDatasetValidateResultType> {
  try {
    if (secrets.apiVersion !== "v1" && isChatUserApiKey(secrets.apiKey)) {
      await listMaxKBViaV3ChatKey(secrets);
      return {
        ok: true,
        message: "Connected to MaxKB v3 External Retrieval API",
      };
    }

    await requestMaxKBAdmin<unknown>(
      secrets,
      getAdminListPath(secrets, { page: 1, pageSize: 1 }),
      {
        method: "GET",
      },
    );
    return { ok: true, message: "Connected to MaxKB API" };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error ? err.message : "Failed to connect to MaxKB",
    };
  }
}

export async function listMaxKBDatasets(
  input: ExternalDatasetListDatasetsInputType,
  secrets: MaxKBSecrets,
): Promise<ExternalDatasetListDatasetsResultType> {
  if (secrets.apiVersion !== "v1" && isChatUserApiKey(secrets.apiKey)) {
    return listMaxKBViaV3ChatKey(secrets, input.keyword);
  }

  const pageSize = input.pageSize ?? 20;
  const raw = await requestMaxKBAdmin<
    MaxKBDatasetRecord[] | { records?: MaxKBDatasetRecord[]; total?: number }
  >(secrets, getAdminListPath(secrets, input), { method: "GET" });

  const records = Array.isArray(raw) ? raw : (raw?.records ?? []);
  return {
    datasets: records.map((item) => {
      const desc = item.desc ?? item.description ?? undefined;
      return {
        id: item.id,
        name: item.name,
        ...(desc ? { description: desc } : {}),
      };
    }),
    hasMore: records.length >= pageSize,
  };
}

type MaxKBHitItem = {
  id?: string;
  paragraph_id?: string;
  title?: string;
  paragraph?: string;
  content?: string;
  similarity?: number;
  comprehensive_score?: number;
  document_name?: string;
  document_id?: string;
  dataset_id?: string;
  kb_id?: string;
  citation?: {
    knowledge_id?: string;
    knowledge_name?: string;
    document_id?: string;
    document_name?: string;
    paragraph_id?: string;
  };
};

function mapHitsToChunks(
  rawHits: MaxKBHitItem[],
  includeDocumentId: boolean,
): ExternalDatasetChunkType[] {
  const chunks: ExternalDatasetChunkType[] = [];
  for (const item of rawHits) {
    const content = (item.paragraph ?? item.content ?? "").trim();
    if (!content) continue;
    const score =
      typeof item.similarity === "number" && Number.isFinite(item.similarity)
        ? item.similarity
        : typeof item.comprehensive_score === "number" &&
            Number.isFinite(item.comprehensive_score)
          ? item.comprehensive_score
          : undefined;
    const chunkId = item.id ?? item.paragraph_id ?? item.citation?.paragraph_id;
    const sourceName = item.document_name ?? item.citation?.document_name;
    const documentId = item.document_id ?? item.citation?.document_id;
    const datasetId =
      item.dataset_id ?? item.kb_id ?? item.citation?.knowledge_id;

    chunks.push({
      ...(chunkId ? { id: chunkId } : {}),
      ...(includeDocumentId && documentId ? { documentId } : {}),
      content,
      ...(item.title ? { title: item.title } : {}),
      ...(sourceName ? { sourceName } : {}),
      ...(score !== undefined ? { score } : {}),
      metadata: {
        ...(documentId ? { documentId } : {}),
        ...(datasetId ? { datasetId } : {}),
        ...(typeof item.comprehensive_score === "number"
          ? { comprehensiveScore: item.comprehensive_score }
          : {}),
      },
    });
  }
  return chunks;
}

export async function searchMaxKBDataset(
  input: ExternalDatasetSearchInputType,
  secrets: MaxKBSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetSearchResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for MaxKB retrieval");
  }

  const encodedId = encodeURIComponent(remoteDatasetId);

  // MaxKB v3 对话用户 API Key（chat- 开头）：走官方外部检索接口 /chat/api/v3/knowledge/{id}/retrieve
  if (secrets.apiVersion !== "v1" && isChatUserApiKey(secrets.apiKey)) {
    const res = await requestMaxKBRaw<{ hits?: MaxKBHitItem[] }>(
      secrets,
      `/chat/api/v3/knowledge/${encodedId}/retrieve`,
      {
        method: "POST",
        body: JSON.stringify({
          query_text: input.query,
          top_number: 10,
          similarity: 0,
          search_mode: "embedding",
        }),
      },
    );
    return {
      // MaxKB v3 chat- API Key 不具备管理端段落读取接口，故不暴露 documentId，宿主侧保持只读分块模式
      chunks: mapHitsToChunks(Array.isArray(res?.hits) ? res.hits : [], false),
    };
  }

  // MaxKB v2/v3 管理员 Token 或 v1 接口：走 hit_test
  const workspaceId = secrets.workspaceId || "default";
  const path =
    secrets.apiVersion === "v1"
      ? `/api/dataset/${encodedId}/hit_test`
      : `/admin/api/workspace/${encodeURIComponent(workspaceId)}/knowledge/${encodedId}/hit_test`;

  const body = JSON.stringify({
    query_text: input.query,
    top_number: 10,
    similarity: 0,
    search_mode: "embedding",
  });

  // MaxKB v1（v1.10.x）固定使用 PUT；v2 早期版本（如 2.4.1）使用 PUT，后续 v2.10+ 与 v3.0+ 改为 POST。
  // v2 管理员模式优先发 POST，仅在明确返回 Method Not Allowed 时回退 PUT，避免对鉴权或其他业务异常误重试。
  let raw: MaxKBHitItem[];
  if (secrets.apiVersion === "v1") {
    raw = await requestMaxKBAdmin<MaxKBHitItem[]>(secrets, path, {
      method: "PUT",
      body,
    });
  } else {
    try {
      raw = await requestMaxKBAdmin<MaxKBHitItem[]>(secrets, path, {
        method: "POST",
        body,
      });
    } catch (err) {
      if (!isMaxKBMethodNotAllowedError(err)) {
        throw err;
      }
      raw = await requestMaxKBAdmin<MaxKBHitItem[]>(secrets, path, {
        method: "PUT",
        body,
      });
    }
  }

  return { chunks: mapHitsToChunks(Array.isArray(raw) ? raw : [], true) };
}

type MaxKBParagraphRecord = {
  id?: string;
  title?: string;
  content?: string;
};

export async function getMaxKBDocument(
  input: ExternalDatasetGetDocumentInputType,
  secrets: MaxKBSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetDocumentResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for MaxKB document preview");
  }
  if (secrets.apiVersion !== "v1" && isChatUserApiKey(secrets.apiKey)) {
    throw new Error(
      "MaxKB v3 chat- API keys do not support full document paragraph reading; use an Admin Token instead",
    );
  }

  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const encodedDatasetId = encodeURIComponent(remoteDatasetId);
  const encodedDocumentId = encodeURIComponent(input.documentId);
  const workspaceId = secrets.workspaceId || "default";
  const path =
    secrets.apiVersion === "v1"
      ? `/api/dataset/${encodedDatasetId}/document/${encodedDocumentId}/paragraph/${page}/${pageSize}`
      : `/admin/api/workspace/${encodeURIComponent(workspaceId)}/knowledge/${encodedDatasetId}/document/${encodedDocumentId}/paragraph/${page}/${pageSize}`;

  const raw = await requestMaxKBAdmin<
    | MaxKBParagraphRecord[]
    | { records?: MaxKBParagraphRecord[]; total?: number }
  >(secrets, path, { method: "GET" });

  const records = Array.isArray(raw) ? raw : (raw?.records ?? []);
  const total =
    !Array.isArray(raw) && typeof raw?.total === "number"
      ? raw.total
      : undefined;
  const offset = (page - 1) * pageSize;

  const chunks = records
    .map((item, idx) => {
      const content = item.content?.trim();
      if (!content) return null;
      return {
        ...(item.id ? { id: item.id } : {}),
        ...(item.title ? { title: item.title } : {}),
        content,
        chunkIndex: offset + idx,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    kind: "chunks",
    documentId: input.documentId,
    chunks,
    ...(total !== undefined ? { total } : {}),
    page,
    pageSize,
    hasMore:
      total !== undefined
        ? page * pageSize < total
        : records.length >= pageSize,
  };
}

export async function getMaxKBChunk(
  input: ExternalDatasetGetChunkInputType,
  secrets: MaxKBSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetGetChunkResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for MaxKB chunk lookup");
  }
  if (!input.documentId) {
    throw new Error("documentId is required for MaxKB chunk lookup");
  }
  if (secrets.apiVersion !== "v1" && isChatUserApiKey(secrets.apiKey)) {
    throw new Error(
      "MaxKB v3 chat- API keys do not support paragraph detail reading; use an Admin Token instead",
    );
  }

  const encodedDatasetId = encodeURIComponent(remoteDatasetId);
  const encodedDocumentId = encodeURIComponent(input.documentId);
  const encodedChunkId = encodeURIComponent(input.chunkId);
  const workspaceId = secrets.workspaceId || "default";
  const path =
    secrets.apiVersion === "v1"
      ? `/api/dataset/${encodedDatasetId}/document/${encodedDocumentId}/paragraph/${encodedChunkId}`
      : `/admin/api/workspace/${encodeURIComponent(workspaceId)}/knowledge/${encodedDatasetId}/document/${encodedDocumentId}/paragraph/${encodedChunkId}`;

  const raw = await requestMaxKBAdmin<MaxKBParagraphRecord>(secrets, path, {
    method: "GET",
  });
  const content = raw?.content?.trim();
  if (!content) {
    throw new Error("MaxKB paragraph not found (404)");
  }

  return {
    chunkId: raw.id || input.chunkId,
    documentId: input.documentId,
    content,
    ...(raw.title ? { title: raw.title } : {}),
  };
}

export async function downloadMaxKBDocument(
  input: ExternalDatasetDownloadDocumentInputType,
  secrets: MaxKBSecrets,
  remoteDatasetId?: string,
): Promise<ExternalDatasetDownloadDocumentResultType> {
  if (!remoteDatasetId) {
    throw new Error("remoteDatasetId is required for MaxKB document download");
  }
  if (secrets.apiVersion === "v1") {
    throw new Error(
      "MaxKB v1 API does not support source file download; use MaxKB v2/v3 with an Admin Token",
    );
  }
  if (isChatUserApiKey(secrets.apiKey)) {
    throw new Error(
      "MaxKB v3 chat- API keys do not support source file download; use an Admin Token instead",
    );
  }

  const encodedDatasetId = encodeURIComponent(remoteDatasetId);
  const encodedDocumentId = encodeURIComponent(input.documentId);
  const workspaceId = secrets.workspaceId || "default";
  const url = `${normalizeBaseUrl(secrets.baseUrl)}/admin/api/workspace/${encodeURIComponent(workspaceId)}/knowledge/${encodedDatasetId}/document/${encodedDocumentId}/download_source_file`;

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
      `MaxKB API request failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  const contentDisposition = response.headers.get("content-disposition");
  const buffer = await readBoundedBinary(
    response,
    MAX_EXTERNAL_DATASET_DOWNLOAD_FILE_BYTES,
  );
  if (buffer.byteLength === 0) {
    throw new Error("Downloaded MaxKB file is empty");
  }

  // MaxKB 业务异常（如非上传文件无源文件）可能返回 HTTP 200 + application/json 且无 attachment 头。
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
      if (
        typeof envelope.code === "number" &&
        envelope.code !== 200 &&
        envelope.code !== 0
      ) {
        throw new Error(
          `MaxKB API error (code=${envelope.code}): ${envelope.message || "Unknown error"}`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("MaxKB API error")) {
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
