import { z } from "zod";
import { delay } from "../utils/delay";
import {
  addressOf,
  backoffMs,
  checkOxrUpload,
  type Endpoint,
  messageOf,
  newIdempotencyKey,
  postOnce,
  resolveEndpoint,
  SoMarkError,
  taskErrorOf,
  taskStatus,
} from "./client";

const OutputFormatEnum = z.enum(["json", "markdown"]);
const ImageFormatEnum = z.enum(["url", "base64", "none"]);
const FormulaFormatEnum = z.enum(["latex", "mathml", "ascii"]);
const TableFormatEnum = z.enum(["markdown", "html", "image"]);
const ChemicalStructureFormatEnum = z.enum(["image"]);

export const InputType = z.object({
  site: z.string().optional().default(""),
  baseUrl: z.string().optional().default(""),
  apiKey: z.string().optional().default(""),
  file: z.array(z.string()).min(1, "file is required"),
  // A node whose list was never touched may send [], which means the default too.
  outputFormats: z
    .array(OutputFormatEnum)
    .default([])
    .transform((formats) =>
      formats.length > 0 ? formats : OutputFormatEnum.options,
    ),
  imageFormat: ImageFormatEnum.default("url"),
  formulaFormat: FormulaFormatEnum.default("latex"),
  tableFormat: TableFormatEnum.default("html"),
  chemicalStructureFormat: ChemicalStructureFormatEnum.default("image"),
  enableTextCrossPage: z.boolean().default(false),
  enableTableCrossPage: z.boolean().default(false),
  enableTitleLevelRecognition: z.boolean().default(false),
  enableInlineImage: z.boolean().default(false),
  enableTableImage: z.boolean().default(true),
  enableImageUnderstanding: z.boolean().default(true),
  keepHeaderFooter: z.boolean().default(false),
  enablePageRotate: z.boolean().default(false),
  enableWordTracing: z.boolean().default(false),
});
export type InputProps = z.infer<typeof InputType>;

export const FileResultType = z.object({
  markdown: z.string().default(""),
  json: z.record(z.string(), z.any()).default({}),
  warning: z.string().optional(),
  error: z.string().optional(),
});
export type FileResult = z.infer<typeof FileResultType>;

export const OutputType = z.object({
  results: z.array(FileResultType).default([]),
});
export type OutputProps = z.infer<typeof OutputType>;

// Submit phase: resend rate limits (1101/1124), HTTP 429/5xx and transport failures with backoff.
// Every resend reuses the submission's Idempotency-Key, so no second task is created and nothing is charged twice.
const SUBMIT_BUDGET_MS = 10 * 60_000;
const SUBMIT_REQUEST_TIMEOUT_MS = 60_000;
// Poll phase: keep checking the task until it succeeds, fails or the budget runs out.
const POLL_BUDGET_MS = 10 * 60_000;
const POLL_REQUEST_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_BASE_MS = 2_000;
const POLL_INTERVAL_MAX_MS = 10_000;
const POLL_INTERVAL_GROWTH = 1.5;
const POLL_MAX_TRANSIENT_FAILURES = 5; // failed status checks in a row tolerated while polling
// Time to download one file from FastGPT, body included.
const DOWNLOAD_TIMEOUT_MS = 2 * 60_000;

type TaskOutputs = { markdown?: unknown; json?: unknown };

type ParseOptions = Pick<
  InputProps,
  | "outputFormats"
  | "imageFormat"
  | "formulaFormat"
  | "tableFormat"
  | "chemicalStructureFormat"
  | "enableTextCrossPage"
  | "enableTableCrossPage"
  | "enableTitleLevelRecognition"
  | "enableInlineImage"
  | "enableTableImage"
  | "enableImageUnderstanding"
  | "keepHeaderFooter"
  | "enablePageRotate"
  | "enableWordTracing"
>;

function normalizeFileName(filename: string): string {
  return filename.split(/[\\/]/).at(-1)?.trim() || "";
}

/** The file name in a Content-Disposition header, or "". */
function headerFileName(header: string | null): string {
  const encoded = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(header ?? "");
  if (encoded?.[1]) {
    try {
      return normalizeFileName(decodeURIComponent(encoded[1].trim()));
    } catch {
      // Not valid percent-encoding: use the plain name.
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header ?? "");
  return normalizeFileName(plain?.[1] ?? plain?.[2] ?? "");
}

/**
 * SoMark tells the file type from the extension. FastGPT's signed links (/api/system/file/d/<signature>)
 * have no name in them, only in the header of the download, so the URL path comes last.
 */
function getFileName(fileUrl: string, disposition: string | null): string {
  try {
    const url = new URL(fileUrl);
    const filename = url.searchParams.get("filename");
    if (filename) {
      return normalizeFileName(filename) || "document";
    }
    const sent = headerFileName(disposition);
    if (/\.[^.]+$/.test(sent)) return sent;

    const name = decodeURIComponent(
      url.pathname.split("/").filter(Boolean).at(-1) ?? "",
    );
    return normalizeFileName(name) || "document";
  } catch {
    return "document";
  }
}

async function fetchFileBlob(
  fileUrl: string,
): Promise<{ blob: Blob; filename: string }> {
  const failed = (err: unknown): Error =>
    new Error(
      err instanceof Error && err.name === "TimeoutError"
        ? `Downloading the file took longer than ${DOWNLOAD_TIMEOUT_MS / 1000}s. Please check the network between the plugin service and the FastGPT file URL / 下载文件超时，请检查插件服务到文件链接的网络`
        : "Failed to download file. Please ensure the FastGPT file URL is accessible from the plugin service",
    );

  let response: Response;
  try {
    response = await fetch(fileUrl, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (err) {
    throw failed(err);
  }
  if (!response.ok) {
    const status = [response.status, response.statusText]
      .filter(Boolean)
      .join(" ");
    throw new Error(
      `Failed to download file (HTTP ${status}). Please ensure the FastGPT file URL is accessible from the plugin service`,
    );
  }

  let blob: Blob;
  try {
    blob = await response.blob();
  } catch (err) {
    throw failed(err);
  }
  return {
    blob,
    filename: getFileName(fileUrl, response.headers.get("content-disposition")),
  };
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The page rotation and word tracing switches of a request. Rotation is sent even when off, as the server may
 * rotate by default. A private deployment may be too old to know either key, so it only gets one that is on.
 */
function switchesOf(
  endpoint: Endpoint,
  options: ParseOptions,
): Record<string, boolean> {
  return {
    ...(options.enablePageRotate || endpoint.tier !== "private"
      ? { enable_page_rotate: options.enablePageRotate }
      : {}),
    ...(options.enableWordTracing ? { enable_word_tracing: true } : {}),
  };
}

/** Whether any block of the JSON output has the boxes of its characters. */
function hasCharacterBoxes(json: Record<string, unknown>): boolean {
  const pages = Array.isArray(json.pages) ? json.pages : [];
  return pages.some((page) => {
    const blocks = recordOf(page)?.blocks;
    return (
      Array.isArray(blocks) &&
      blocks.some((block) => recordOf(block)?.chars !== undefined)
    );
  });
}

/** What was asked for and not done. The parse itself succeeded, so it is no error. */
function warningOf(
  endpoint: Endpoint,
  options: ParseOptions,
  json: Record<string, unknown>,
): string | undefined {
  if (
    endpoint.tier === "oxr" &&
    (options.enablePageRotate || options.enableWordTracing)
  ) {
    return "The OXR Free API ignores page rotation and word tracing. Use the SoMark API for them. / OXR Free API 会忽略页面方向矫正和字符级回溯，请改用 SoMark API";
  }
  if (options.enableWordTracing && !hasCharacterBoxes(json)) {
    return "Word tracing was requested but the result has no character boxes (chars). This SoMark service or file may not support it. / 已开启字符级回溯，但结果里没有逐字坐标（chars），该 SoMark 服务或文件可能不支持";
  }
  return undefined;
}

async function submitTask(
  endpoint: Endpoint,
  file: { blob: Blob; filename: string },
  fields: Array<[string, string]>,
): Promise<string> {
  const idempotencyKey = newIdempotencyKey();
  const deadline = Date.now() + SUBMIT_BUDGET_MS;
  let attempt = 0;

  while (true) {
    let payload: Record<string, unknown>;
    try {
      payload = await postOnce(endpoint, "/parse/async", fields, {
        file,
        idempotencyKey,
        timeoutMs: SUBMIT_REQUEST_TIMEOUT_MS,
      });
    } catch (err) {
      if (!(err instanceof SoMarkError) || !err.retryable) throw err;
      const wait = backoffMs(attempt);
      if (Date.now() + wait > deadline) {
        if (err.isRateLimit) {
          throw new Error(
            `SoMark service is currently busy (rate limit). Please retry later or reduce workflow concurrency (gave up after ${attempt + 1} attempts: ${err.message})`,
          );
        }
        throw new Error(
          `${err.message} (gave up after ${attempt + 1} attempts)`,
        );
      }
      await delay(wait);
      attempt++;
      continue;
    }

    const taskId = recordOf(payload.data)?.task_id;
    if (typeof taskId === "string" && taskId !== "") return taskId;
    if (typeof taskId === "number") return String(taskId);
    throw new Error("SoMark response is missing data.task_id");
  }
}

async function pollTask(
  endpoint: Endpoint,
  taskId: string,
): Promise<TaskOutputs | undefined> {
  const deadline = Date.now() + POLL_BUDGET_MS;
  let interval = POLL_INTERVAL_BASE_MS;
  let transientFailures = 0;

  while (Date.now() < deadline) {
    await delay(interval);
    interval = Math.min(
      Math.floor(interval * POLL_INTERVAL_GROWTH),
      POLL_INTERVAL_MAX_MS,
    );

    let payload: Record<string, unknown>;
    try {
      payload = await postOnce(
        endpoint,
        "/parse/async_check",
        [["task_id", taskId]],
        {
          timeoutMs: POLL_REQUEST_TIMEOUT_MS,
        },
      );
    } catch (err) {
      if (!(err instanceof SoMarkError) || !err.retryable) throw err;
      transientFailures++;
      if (transientFailures > POLL_MAX_TRANSIENT_FAILURES) {
        throw new Error(
          `${err.message} (gave up after ${transientFailures} failed status checks in a row)`,
        );
      }
      continue;
    }
    transientFailures = 0;

    const data = recordOf(payload.data);
    const status = taskStatus(data);
    if (status === "failed") {
      const detail = taskErrorOf(data) || messageOf(payload) || "task failed";
      throw new Error(`SoMark task failed: ${detail}`);
    }
    const result = recordOf(data?.result);
    if (status === "success" && result) {
      return recordOf(result.outputs);
    }
    // waiting / queuing / processing / converting, or success without its result yet: check again
  }

  throw new Error(
    `SoMark task ${taskId} timed out after ${POLL_BUDGET_MS / 1000}s while waiting for completion`,
  );
}

async function parseOneFile(
  fileUrl: string,
  endpoint: Endpoint,
  options: ParseOptions,
): Promise<FileResult> {
  if (!fileUrl) {
    throw new Error("File path is required");
  }

  const file = await fetchFileBlob(fileUrl);

  // The OXR Free API refuses files over its limits before anything is uploaded.
  if (endpoint.tier === "oxr") {
    checkOxrUpload(
      file.filename,
      new Uint8Array(await file.blob.arrayBuffer()),
    );
  }

  // The character boxes only exist in the JSON output.
  const outputFormats =
    options.enableWordTracing && !options.outputFormats.includes("json")
      ? [...options.outputFormats, "json" as const]
      : options.outputFormats;
  const fields: Array<[string, string]> = outputFormats.map((format) => [
    "output_formats",
    format,
  ]);
  fields.push([
    "element_formats",
    JSON.stringify({
      image: options.imageFormat,
      formula: options.formulaFormat,
      table: options.tableFormat,
      cs: options.chemicalStructureFormat,
    }),
  ]);
  fields.push([
    "feature_config",
    JSON.stringify({
      enable_text_cross_page: options.enableTextCrossPage,
      enable_table_cross_page: options.enableTableCrossPage,
      enable_title_level_recognition: options.enableTitleLevelRecognition,
      enable_inline_image: options.enableInlineImage,
      enable_table_image: options.enableTableImage,
      enable_image_understanding: options.enableImageUnderstanding,
      keep_header_footer: options.keepHeaderFooter,
      ...switchesOf(endpoint, options),
    }),
  ]);

  const taskId = await submitTask(endpoint, file, fields);
  const outputs = await pollTask(endpoint, taskId);

  if (!outputs) {
    throw new Error("SoMark response has no outputs");
  }
  const markdown = typeof outputs.markdown === "string" ? outputs.markdown : "";
  const json = recordOf(outputs.json) ?? {};

  const warning = warningOf(endpoint, options, json);

  return {
    markdown: outputFormats.includes("markdown") ? markdown : "",
    json: outputFormats.includes("json") ? json : {},
    ...(warning ? { warning } : {}),
  };
}

export async function tool(props: InputProps): Promise<OutputProps> {
  const { apiKey, site, baseUrl, file, ...options } = props;

  // The address decides the tier (official / OXR Free API / private) and whether the key is sent.
  const endpoint = resolveEndpoint(addressOf(site, baseUrl), apiKey);

  const results: FileResult[] = [];
  for (const fileUrl of file) {
    try {
      results.push(await parseOneFile(fileUrl, endpoint, options));
    } catch (err) {
      results.push({
        markdown: "",
        json: {},
        error: toErrorMessage(err),
      });
    }
  }

  const failedIndexes = results
    .map((result, index) => (result.error ? index : -1))
    .filter((index) => index >= 0);
  if (failedIndexes.length > 0) {
    const reasons = failedIndexes
      .map((index) => `[${index}] ${results[index]?.error ?? "unknown error"}`)
      .join("; ");
    throw new Error(
      `${failedIndexes.length} of ${results.length} file(s) failed to parse: ${reasons}`,
    );
  }

  return { results };
}
