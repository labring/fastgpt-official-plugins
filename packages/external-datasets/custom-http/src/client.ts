import {
  defineSecretSchema,
  type ExternalDatasetChunkType,
  type ExternalDatasetSearchInputType,
  type ExternalDatasetSearchResultType,
  type ExternalDatasetValidateResultType,
} from "@fastgpt-plugin/sdk-factory";
import z from "zod";

export const secretSchema = defineSecretSchema({
  endpoint: {
    type: z.string().trim().url(),
    title: { en: "Retrieval Endpoint URL", "zh-CN": "检索接口地址" },
    description: {
      en: "HTTP POST endpoint following FastGPT external dataset REST contract",
      "zh-CN": "遵循 FastGPT 标准外部知识库 REST 契约的 POST 检索接口地址",
    },
    isSecret: false,
  },
  validateEndpoint: {
    type: z.string().trim().url().optional(),
    title: {
      en: "Health / Validate URL (Optional)",
      "zh-CN": "健康校验地址（可选）",
    },
    description: {
      en: "Optional GET endpoint for connectivity validation",
      "zh-CN": "可选，用于测试连通性与鉴权的 GET 校验地址",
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

function buildHeaders(secrets: CustomHttpSecrets): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secrets.extraHeadersJson?.trim()) {
    const parsed = JSON.parse(secrets.extraHeadersJson) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("extraHeadersJson must be a valid JSON object");
    }
    for (const [key, val] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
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

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

const isSafeHttpUrl = (value: unknown): value is string =>
  typeof value === "string" && /^https?:\/\//i.test(value.trim());

export async function validateCustomHttp(
  secrets: CustomHttpSecrets,
): Promise<ExternalDatasetValidateResultType> {
  try {
    const headers = buildHeaders(secrets);
    if (secrets.validateEndpoint) {
      const res = await fetch(secrets.validateEndpoint, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (!res.ok) {
        return {
          ok: false,
          message: `Validation endpoint returned HTTP ${res.status}`,
        };
      }
      return { ok: true, message: "Validation endpoint reachable" };
    }

    const res = await fetch(secrets.endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ query: "ping", topK: 1 }),
      signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { ok: false, message: `Endpoint returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as { chunks?: unknown };
    if (!Array.isArray(json?.chunks)) {
      return {
        ok: false,
        message: "Response JSON must contain a chunks array",
      };
    }
    return { ok: true, message: "Connected to custom HTTP dataset endpoint" };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : "Failed to connect to custom HTTP endpoint",
    };
  }
}

export async function searchCustomHttp(
  input: ExternalDatasetSearchInputType,
  secrets: CustomHttpSecrets,
): Promise<ExternalDatasetSearchResultType> {
  const headers = buildHeaders(secrets);
  const res = await fetch(secrets.endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Custom HTTP dataset request failed (${res.status}): ${errText.slice(0, 300) || res.statusText}`,
    );
  }

  const raw = (await res.json()) as {
    chunks?: Array<Record<string, unknown>>;
    requestId?: string;
  };
  if (!Array.isArray(raw?.chunks)) {
    throw new Error(
      "Invalid custom HTTP dataset response: missing chunks array",
    );
  }

  const chunks: ExternalDatasetChunkType[] = [];
  for (const item of raw.chunks) {
    const content =
      typeof item?.content === "string" ? item.content.trim() : "";
    if (!content) continue;

    chunks.push({
      ...(typeof item.id === "string" && item.id ? { id: item.id } : {}),
      ...(typeof item.documentId === "string" && item.documentId
        ? { documentId: item.documentId }
        : {}),
      content,
      ...(typeof item.title === "string" && item.title
        ? { title: item.title }
        : {}),
      ...(typeof item.sourceName === "string" && item.sourceName
        ? { sourceName: item.sourceName }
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
      ...(item.metadata &&
      typeof item.metadata === "object" &&
      !Array.isArray(item.metadata)
        ? { metadata: item.metadata as Record<string, unknown> }
        : {}),
    });
  }

  return {
    chunks,
    ...(typeof raw.requestId === "string" ? { requestId: raw.requestId } : {}),
  };
}
