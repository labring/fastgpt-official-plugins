import { z } from "zod";
import { TINYFISH_FETCH_URL, tinyfishRequest } from "../../../client";

const MAX_URLS = 10;
// FastGPT stops a plugin call after 120 seconds by default, so finish before that.
const PER_URL_TIMEOUT_MS = 90_000;
const REQUEST_TIMEOUT_MS = 110_000;

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

// Separators can appear inside a URL, so split on them only when every piece is a URL.
function splitUrls(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return value
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((part) => {
      const pieces = part.split(/[,，、;；]/).filter(Boolean);
      return pieces.length > 0 && pieces.every(isHttpUrl) ? pieces : [part];
    });
}

const httpUrl = z
  .string()
  .trim()
  .refine(isHttpUrl, "Each URL must be an http or https URL");

export const InputType = z.object({
  apiKey: z.string(),
  urls: z.preprocess(splitUrls, z.array(httpUrl).min(1).max(MAX_URLS)),
  format: z.enum(["markdown", "html"]).optional().default("markdown"),
});

export const FetchResultType = z.object({
  url: z.string().meta({
    title: "链接",
    "x-i18n": { title: { en: "URL", "zh-CN": "链接" } },
  }),
  finalUrl: z.string().meta({
    title: "最终链接",
    "x-i18n": { title: { en: "Final URL", "zh-CN": "最终链接" } },
  }),
  title: z.string().meta({
    title: "标题",
    "x-i18n": { title: { en: "Title", "zh-CN": "标题" } },
  }),
  content: z.string().meta({
    title: "页面内容",
    "x-i18n": { title: { en: "Page content", "zh-CN": "页面内容" } },
  }),
});

export const FetchErrorType = z.object({
  url: z.string().meta({
    title: "链接",
    "x-i18n": { title: { en: "URL", "zh-CN": "链接" } },
  }),
  error: z.string().meta({
    title: "错误",
    "x-i18n": { title: { en: "Error", "zh-CN": "错误" } },
  }),
  status: z
    .number()
    .optional()
    .meta({
      title: "HTTP 状态码",
      "x-i18n": { title: { en: "HTTP status", "zh-CN": "HTTP 状态码" } },
    }),
});

export const OutputType = z.object({
  results: z.array(FetchResultType),
  errors: z.array(FetchErrorType),
});

type ApiFetchResult = {
  url?: string;
  final_url?: string;
  title?: string | null;
  text?: unknown;
};

type ApiFetchError = { url?: string; error?: unknown; status?: unknown };

function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

export async function tool({
  apiKey,
  urls,
  format,
}: z.infer<typeof InputType>): Promise<z.infer<typeof OutputType>> {
  const data = await tinyfishRequest<{ results?: unknown; errors?: unknown }>({
    apiKey,
    method: "POST",
    url: TINYFISH_FETCH_URL,
    body: { urls, format, per_url_timeout_ms: PER_URL_TIMEOUT_MS },
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  const results = Array.isArray(data.results) ? data.results : [];
  const errors = Array.isArray(data.errors) ? data.errors : [];

  return {
    results: results
      .filter((item): item is ApiFetchResult => isRecord(item))
      .map((item) => ({
        url: item.url ?? "",
        finalUrl: item.final_url ?? item.url ?? "",
        title: item.title ?? "",
        content: toText(item.text),
      })),
    errors: errors
      .filter((item): item is ApiFetchError => isRecord(item))
      .map((item) => ({
        url: item.url ?? "",
        error: toText(item.error) || "Unknown error",
        ...(typeof item.status === "number" ? { status: item.status } : {}),
      })),
  };
}
