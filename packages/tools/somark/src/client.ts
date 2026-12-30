/**
 * Requests to the SoMark API for the FastGPT tools.
 *
 * Kept in line with the SoMark CLI, the MCP server, the skills and the Dify and DSH plugins:
 *
 * - Three tiers, decided by the address alone. "official": somark.cn / somark.ai, https only, an API key
 *   required. "oxr": the OXR Free API at OXR_BASE_URL, with no credential and client-side limits (10 MB,
 *   20 pages, 8 file types); a file over them is refused before upload, never truncated. "private": a
 *   private deployment, with its own key or none.
 * - A request carries at most one credential, and never an empty `api_key` field. The OXR Free API gets none.
 * - Every parse submission carries an Idempotency-Key, generated once and reused by its resends, so that
 *   sending it again never creates a second task or charges twice.
 * - Refusals keep their HTTP status, code and `data.reason`, which become a step the user can take.
 * - Redirects are never followed: the form holds the API key, and a 307/308 would send it to another address.
 * - Rate limits (1101, 1124), HTTP 429/5xx and transport failures may be sent again; nothing else is.
 */

import { inflateSync, constants as zlibConstants } from "node:zlib";

// ---------------------------------------------------------------- tiers

export const OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  "somark.cn",
  "www.somark.cn",
  "somark.ai",
  "www.somark.ai",
  "somark.tech",
  "www.somark.tech",
]);

export const OXR_BASE_URL = "https://free-oxr.somark.cn/api/v1";
const OXR_HOST = "free-oxr.somark.cn";
export const OXR_MAX_BYTES = 10 * 1024 * 1024;
export const OXR_MAX_PAGES = 20;
const PDF_OBJSTM_MAX_INFLATE_BYTES = 16 * 1024 * 1024;
export const OXR_SUFFIXES: ReadonlySet<string> = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".bmp",
  ".tif",
  ".tiff",
  ".webp",
]);

/** The choices of the site list in the tool's secret settings. FastGPT shows them as they are, in every language. */
export const SITES = [
  "Mainland China (somark.cn)",
  "Global (somark.ai)",
  "OXR Free API",
  "Private deployment",
] as const;

/** The API address of the chosen site; `privateUrl` counts only for a private deployment. */
export function addressOf(site: string, privateUrl: string): string {
  switch (site) {
    case "Mainland China (somark.cn)":
      return "https://somark.cn/api/v1";
    case "Global (somark.ai)":
      return "https://somark.ai/api/v1";
    case "OXR Free API":
      return OXR_BASE_URL;
    case "Private deployment":
      if (privateUrl.trim() === "") {
        throw new Error(
          "Enter the private deployment address in the tool's secret settings / 选择 Private deployment 时，请在工具密钥配置里填写私有化部署地址",
        );
      }
      return privateUrl;
    case "":
      throw new Error(
        "Choose a SoMark site in the tool's secret settings / 请在工具密钥配置里选择服务站点",
      );
    default:
      throw new Error(
        `Unknown SoMark site: ${site}. Choose one of: ${SITES.join(", ")} / 服务站点无效，请重新选择`,
      );
  }
}

/** Whether an address is the OXR Free API, which has no account. */
export function isOxrAddress(address: string): boolean {
  return parseURL(address.trim())?.hostname.toLowerCase() === OXR_HOST;
}

export type Tier = "official" | "oxr" | "private";

/** Where requests go, and the one credential they carry, if any. */
export type Endpoint = {
  tier: Tier;
  baseURL: string;
  apiKey?: string;
};

// ---------------------------------------------------------------- errors

const RETRY_CODES: ReadonlySet<number> = new Set([1101, 1124]); // rate limit / concurrency slots full
const RETRY_HTTP_STATUSES: ReadonlySet<number> = new Set([
  429, 500, 502, 503, 504,
]);

/** What the user can do about a refusal, by the stable reason the API gives in `data.reason`. */
const REASON_HINTS: Readonly<Record<string, string>> = {
  key_without_project:
    "This API key is not bound to a project. Choose a project for it in the SoMark workbench, then retry. / 这个 API Key 还没有绑定项目，请到 SoMark 工作台为它选择项目后重试",
  project_unavailable:
    "The project of this API key is no longer available (it may have been deleted). Use another API key. / 这个 API Key 所属的项目已不可用（可能已删除），请换一个 API Key",
  multiple_credentials:
    "A request can carry only one credential. / 一次请求只能使用一种凭证",
  invalid_token:
    "The credential was rejected. Check the API key in the tool's secret settings. / 凭证被拒绝，请检查工具密钥配置里的 API Key",
};

/** What an API error code means, for the codes a user can act on. */
const CODE_HINTS: Readonly<Record<number, string>> = {
  1101: "SoMark is busy (rate limit). Retry later or lower the workflow concurrency. / SoMark 当前繁忙（限流），请稍后重试或降低工作流并发",
  1124: "SoMark is busy (concurrency limit). Retry later or lower the workflow concurrency. / SoMark 当前繁忙（并发已满），请稍后重试或降低工作流并发",
  1102: "Parsing timed out on the server. / 服务端解析超时",
  1104: "Unsupported file type. / 不支持的文件类型",
  1105: "Invalid parameter. / 参数无效",
  1106: "Invalid parameter or unknown task. / 参数无效或任务不存在",
  1107: "Invalid or missing API key. Check the API key in the tool's secret settings. / API Key 无效或缺失，请检查工具密钥配置",
  1108: "Insufficient page balance. Top up in the SoMark workbench. / 页数余额不足，请到 SoMark 工作台充值",
  1118: "File too large. / 文件过大",
  1123: "Insufficient page balance. Top up in the SoMark workbench. / 页数余额不足，请到 SoMark 工作台充值",
  1132: "File too large. / 文件过大",
  1133: "Invalid parameter. / 参数无效",
  1137: "Parsing failed. / 解析失败",
  1206: "No such project in this account. A project ID looks like prj_60. / 这个账户下没有该项目，项目 ID 形如 prj_60",
};

type SoMarkErrorDetails = {
  code?: number | undefined;
  status?: number | undefined;
  reason?: string | undefined;
  retryable?: boolean | undefined;
};

/** A SoMark request failed. `retryable` says whether sending the same request again may help. */
export class SoMarkError extends Error {
  readonly code: number | undefined;
  readonly status: number | undefined;
  readonly reason: string | undefined;
  readonly retryable: boolean;

  constructor(message: string, details: SoMarkErrorDetails = {}) {
    super(message);
    this.name = "SoMarkError";
    this.code = details.code;
    this.status = details.status;
    this.reason = details.reason;
    this.retryable = details.retryable ?? false;
  }

  get isRateLimit(): boolean {
    return (
      (this.code !== undefined && RETRY_CODES.has(this.code)) ||
      this.status === 429
    );
  }
}

// ---------------------------------------------------------------- endpoint

function parseURL(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

/**
 * The address and credential of the tool's secrets. Throws an Error with a message safe to show when they
 * cannot work. The address alone decides the tier: an official address is official (https and a key
 * required) and the OXR Free API's address is the OXR Free API, whatever else is entered.
 */
export function resolveEndpoint(
  baseUrl: string,
  apiKey: string | undefined,
): Endpoint {
  const url = baseUrl.trim().replace(/\/+$/, "");
  const key = apiKey?.trim() || undefined;
  if (url === "") {
    throw new Error("Service address is required / 请填写服务地址");
  }
  const parts = parseURL(url);
  if (!parts || (parts.protocol !== "http:" && parts.protocol !== "https:")) {
    throw new Error(
      "Service address must start with http:// or https:// / 服务地址必须以 http:// 或 https:// 开头",
    );
  }
  if (parts.username || parts.password || parts.search || parts.hash) {
    throw new Error(
      "Service address must not contain a user name, password, query or fragment / 服务地址不能包含账号、密码、查询参数或片段",
    );
  }

  const host = parts.hostname.toLowerCase();
  if (host === OXR_HOST) {
    // The OXR Free API takes no credential: a key entered here is never sent.
    return { tier: "oxr", baseURL: OXR_BASE_URL };
  }
  if (OFFICIAL_HOSTS.has(host)) {
    if (parts.protocol !== "https:" || parts.port !== "") {
      throw new Error(
        `SoMark official addresses must use https:// on the default port: ${url} / SoMark 官方地址必须使用 https://`,
      );
    }
    if (!key) {
      throw new Error(
        `API Key is required when using the SoMark API. Add it in the tool's secret settings, or choose OXR Free API there. / 使用 SoMark API 需要在工具密钥配置中填写 API Key，或改选 OXR Free API`,
      );
    }
    return { tier: "official", baseURL: url, apiKey: key };
  }
  return key
    ? { tier: "private", baseURL: url, apiKey: key }
    : { tier: "private", baseURL: url };
}

// ---------------------------------------------------------------- requests

/** 32 characters of [0-9a-f]: within the 16-64 [A-Za-z0-9_-] the API accepts. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

/** Exponential backoff with jitter, so that concurrent workflow runs do not retry in step. */
export function backoffMs(
  attempt: number,
  baseMs = 1_000,
  capMs = 10_000,
  jitterMs = 500,
): number {
  return (
    Math.min(baseMs * 2 ** attempt, capMs) +
    Math.floor(Math.random() * jitterMs)
  );
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function integerOf(value: unknown): number | undefined {
  if (typeof value === "boolean" || value === null || value === undefined)
    return undefined;
  const number = Number(value);
  return Number.isInteger(number) ? number : undefined;
}

function firstText(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return "";
}

/** The stable reason the API gives, in `data.reason` (documented) or at the top level. */
export function reasonOf(payload: unknown): string | undefined {
  const record = recordOf(payload);
  const reason = recordOf(record?.data)?.reason ?? record?.reason;
  return typeof reason === "string" && reason !== "" ? reason : undefined;
}

/** The most descriptive error text of an answer, or "". */
export function messageOf(payload: unknown): string {
  const record = recordOf(payload);
  return (
    firstText(record, ["message", "msg", "error", "detail"]) ||
    firstText(recordOf(record?.data), [
      "error_message",
      "error",
      "message",
      "msg",
      "detail",
    ])
  );
}

/** Why a task failed, from its `data` block. */
export function taskErrorOf(data: unknown): string {
  return firstText(recordOf(data), [
    "error_message",
    "error",
    "message",
    "msg",
    "detail",
  ]);
}

/** The task status in lower case: the API has answered both SUCCESS and success. */
export function taskStatus(data: unknown): string {
  const status = recordOf(data)?.status;
  return typeof status === "string" ? status.trim().toLowerCase() : "";
}

function hintOf(
  reason: string | undefined,
  code: number | undefined,
  status: number | undefined,
): string | undefined {
  const byReason = reason !== undefined ? REASON_HINTS[reason] : undefined;
  if (byReason) return byReason;
  const byCode = code !== undefined ? CODE_HINTS[code] : undefined;
  if (byCode) return byCode;
  return status === 401 || status === 403
    ? REASON_HINTS.invalid_token
    : undefined;
}

function withHint(text: string, server: string, hint: string | undefined) {
  let message = text;
  if (server) message += `: ${server}`;
  if (hint && hint !== server) message += ` — ${hint}`;
  return message;
}

function connectionError(
  endpoint: Endpoint,
  path: string,
  timedOut: boolean,
): SoMarkError {
  const url = parseURL(endpoint.baseURL);
  const protocol = url?.protocol === "https:" ? "HTTPS" : "HTTP";
  const where = `${url?.host ?? endpoint.baseURL}${path}`;
  return new SoMarkError(
    `Connection to the SoMark service at ${where} over ${protocol} ${timedOut ? "timed out" : "failed"}. Please make sure the service is running and reachable from the plugin runtime`,
    { retryable: true },
  );
}

export type PostOptions = {
  timeoutMs: number;
  idempotencyKey?: string;
  file?: { blob: Blob; filename: string };
  /** Send the fields URL-encoded instead of as a multipart form. Not for files. */
  urlEncoded?: boolean;
};

/**
 * POST one form and return the JSON body of a successful answer (code 0).
 *
 * Throws SoMarkError; its `retryable` flag tells whether the caller may send the same request again.
 * The API key goes in the `api_key` field only when there is one and the tier takes one.
 */
export async function postOnce(
  endpoint: Endpoint,
  path: string,
  fields: ReadonlyArray<readonly [string, string]>,
  options: PostOptions,
): Promise<Record<string, unknown>> {
  const form = options.urlEncoded ? new URLSearchParams() : new FormData();
  if (options.file && form instanceof FormData) {
    form.append("file", options.file.blob, options.file.filename);
  }
  if (endpoint.apiKey && endpoint.tier !== "oxr") {
    form.append("api_key", endpoint.apiKey);
  }
  for (const [name, value] of fields) {
    form.append(name, value);
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  let status: number;
  let statusText: string;
  let text: string;
  try {
    const response = await fetch(`${endpoint.baseURL}${path}`, {
      method: "POST",
      headers,
      body: form,
      redirect: "manual",
      signal: controller.signal,
    });
    status = response.status;
    statusText = response.statusText;
    // Reading the body can also break off: still a transport failure, safe to send again.
    text = await response.text();
  } catch {
    throw connectionError(endpoint, path, controller.signal.aborted);
  } finally {
    clearTimeout(timer);
  }

  if (status >= 300 && status < 400) {
    throw new SoMarkError(
      `The SoMark service at ${parseURL(endpoint.baseURL)?.host} answered with a redirect (HTTP ${status}), which was not followed to protect the API key. Enter the final address of the service. / 该服务地址发生了重定向，为保护 API Key 没有继续发送，请填写最终的服务地址`,
      { status },
    );
  }

  let payload: Record<string, unknown> | undefined;
  try {
    payload = recordOf(JSON.parse(text));
  } catch {
    payload = undefined;
  }

  if (status >= 400 || payload === undefined) {
    const retryable = RETRY_HTTP_STATUSES.has(status);
    if (payload === undefined) {
      throw new SoMarkError(
        `SoMark service returned a non-JSON response (HTTP ${status}) for ${path}`,
        { status, retryable },
      );
    }
    const code = integerOf(payload.code);
    const reason = reasonOf(payload);
    const head =
      code !== undefined && code !== status
        ? `SoMark request failed (HTTP ${status}, code=${code})`
        : `SoMark request failed (HTTP ${status})`;
    throw new SoMarkError(
      withHint(
        head,
        messageOf(payload) || statusText,
        hintOf(reason, code, status),
      ),
      {
        code,
        status,
        reason,
        retryable: retryable || (code !== undefined && RETRY_CODES.has(code)),
      },
    );
  }

  const code = integerOf(payload.code);
  if (code !== 0) {
    const reason = reasonOf(payload);
    throw new SoMarkError(
      withHint(
        `SoMark API error (code=${code ?? "none"})`,
        messageOf(payload),
        hintOf(reason, code, undefined),
      ),
      {
        code,
        status,
        reason,
        retryable: code !== undefined && RETRY_CODES.has(code),
      },
    );
  }
  return payload;
}

// ---------------------------------------------------------------- OXR Free API limits

function suffixOf(filename: string): string {
  const name = filename.trim().toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot) : "";
}

const OXR_ADVICE =
  "To parse it, choose Mainland China (somark.cn) or Global (somark.ai) as the SoMark site, with an API key. / 如需解析，请把服务站点改为 Mainland China (somark.cn) 或 Global (somark.ai)，并填写 API Key";

/** Refuse a file over the OXR Free API's limits before uploading it: that API would not parse all of it. */
export function checkOxrUpload(filename: string, bytes: Uint8Array): void {
  const suffix = suffixOf(filename);
  if (!OXR_SUFFIXES.has(suffix)) {
    const kind = suffix || "files without an extension";
    throw new SoMarkError(
      `The OXR Free API does not take ${kind}; only PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP. The file was not uploaded. / OXR Free API 不支持 ${suffix || "没有扩展名的"} 文件，仅支持 PDF、PNG、JPG、JPEG、BMP、TIF、TIFF、WebP，文件未上传。${OXR_ADVICE}`,
    );
  }
  if (bytes.length > OXR_MAX_BYTES) {
    const mb = (bytes.length / 1024 / 1024).toFixed(2);
    throw new SoMarkError(
      `The OXR Free API takes files up to 10 MB; this one is ${mb} MB and was not uploaded. / OXR Free API 单个文件不超过 10 MB，当前文件为 ${mb} MB，未上传。${OXR_ADVICE}`,
    );
  }
  if (suffix !== ".pdf") return;
  const pages = pdfPageCount(bytes);
  if (pages === undefined) {
    throw new SoMarkError(
      `The OXR Free API takes up to 20 pages per file, and the page count of this PDF could not be read. It was not uploaded. / OXR Free API 单个文件不超过 20 页，无法确认当前 PDF 的页数，未上传。${OXR_ADVICE}`,
    );
  }
  if (pages > OXR_MAX_PAGES) {
    throw new SoMarkError(
      `The OXR Free API takes up to 20 pages per file; this PDF has ${pages}. It was not uploaded. / OXR Free API 单个文件不超过 20 页，当前 PDF 共 ${pages} 页，未上传。${OXR_ADVICE}`,
    );
  }
}

/**
 * Pages of a PDF, read without a PDF library, as the SoMark MCP server and the DSH plugin do.
 * The root of the page tree, an object of /Type /Pages, holds the total in /Count; it is a plain object
 * or one compressed into an object stream (/Type /ObjStm). Undefined when it cannot be told.
 */
export function pdfPageCount(bytes: Uint8Array): number | undefined {
  const text = Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).toString("latin1");
  const totals: number[] = [];
  const countIn = (chunk: string): void => {
    if (!/\/Type\s*\/Pages\b/.test(chunk)) return;
    const found = /\/Count\s+(\d+)/.exec(chunk);
    if (found) totals.push(Number(found[1]));
  };
  for (const [, body = ""] of text.matchAll(
    /\d+\s+\d+\s+obj\b([\s\S]*?)\bendobj/g,
  )) {
    const at = body.indexOf("stream");
    const head = at < 0 ? body : body.slice(0, at);
    if (at < 0 || !/\/Type\s*\/ObjStm\b/.test(head)) {
      countIn(body);
      continue;
    }
    const first = /\/First\s+(\d+)/.exec(head);
    if (!first) continue;
    let plain: string;
    try {
      const packed = Buffer.from(
        body.slice(at + "stream".length).replace(/^[\r\n]+/, ""),
        "latin1",
      );
      plain = inflateSync(packed, {
        finishFlush: zlibConstants.Z_SYNC_FLUSH,
        maxOutputLength: PDF_OBJSTM_MAX_INFLATE_BYTES,
      }).toString("latin1");
    } catch {
      continue;
    }
    const start = Number(first[1]);
    const offsets = plain
      .slice(0, start)
      .trim()
      .split(/\s+/)
      .filter((_, index) => index % 2 === 1)
      .map(Number);
    if (offsets.some((offset) => !Number.isInteger(offset))) continue;
    offsets.forEach((offset, index) => {
      const end =
        index + 1 < offsets.length
          ? (offsets[index + 1] as number)
          : plain.length - start;
      countIn(plain.slice(start + offset, start + end));
    });
  }
  return totals.length > 0 ? Math.max(...totals) : undefined;
}
