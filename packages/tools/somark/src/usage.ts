import { z } from "zod";
import { delay } from "../utils/delay";
import {
  addressOf,
  backoffMs,
  type Endpoint,
  isOxrAddress,
  postOnce,
  resolveEndpoint,
  SoMarkError,
} from "./client";

// "" is what an input left blank in a workflow sends.
const optionalText = z.string().trim().optional().default("");

export const UsageInputType = z.object({
  site: optionalText,
  baseUrl: optionalText,
  apiKey: optionalText,
  // Anything but a clear yes keeps the account private.
  allowUsage: z
    .unknown()
    .optional()
    .transform((value) => value === true || value === "true"),
  projectId: optionalText,
  startDate: optionalText,
  endDate: optionalText,
});
export type UsageInputProps = z.infer<typeof UsageInputType>;

export const UsageOutputType = z.object({
  remainingPaidPages: z.number(),
  remainingFreePagesToday: z.number(),
  remainingFreePagesThisMonth: z.number(),
  totalPages: z.number(),
  projects: z.array(
    z.object({
      projectId: z.string(),
      projectName: z.string(),
      totalPages: z.number(),
    }),
  ),
});
export type UsageOutputProps = z.infer<typeof UsageOutputType>;

const REQUEST_TIMEOUT_MS = 30_000;
// A usage query changes nothing, so sending it again is always safe.
const MAX_RETRIES = 2;

const recordOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const textOf = (value: unknown): string =>
  value === undefined || value === null ? "" : String(value);

function pagesOf(value: unknown): number {
  const pages = Number(value ?? 0);
  return Number.isFinite(pages) ? Math.trunc(pages) : 0;
}

function checkDate(name: string, value: string): void {
  if (!value) return;
  const date = new Date(`${value}T00:00:00Z`);
  const real =
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(value);
  if (!real) {
    throw new Error(
      `${name} must be a real date in YYYY-MM-DD: ${value} / 日期必须真实存在，格式为 YYYY-MM-DD`,
    );
  }
}

/** Where to ask. Throws when the usage of this account may not or cannot be shown. */
function usageEndpoint(props: UsageInputProps): Endpoint {
  if (!props.allowUsage) {
    throw new Error(
      "Usage queries are turned off. Turn on “Allow usage queries” in the tool's secret settings. / 用量查询未开启，请在工具密钥配置里打开“允许查询用量”",
    );
  }
  const address = addressOf(props.site, props.baseUrl);
  if (isOxrAddress(address)) {
    throw new Error(
      "The OXR Free API has no account and no usage to check. / OXR Free API 没有账户，无法查询用量",
    );
  }
  if (!props.apiKey) {
    throw new Error(
      "API Key is required to check usage. Add it in the tool's secret settings. / 查询用量需要在工具密钥配置里填写 API Key",
    );
  }
  return resolveEndpoint(address, props.apiKey);
}

/** Remaining pages of the whole account, and the pages each project used. Consumes no pages. */
export async function queryUsage(
  props: UsageInputProps,
): Promise<UsageOutputProps> {
  const endpoint = usageEndpoint(props);
  checkDate("startDate", props.startDate);
  checkDate("endDate", props.endDate);
  if (props.startDate && props.endDate && props.startDate > props.endDate) {
    throw new Error(
      `startDate (${props.startDate}) cannot be after endDate (${props.endDate}) / 开始日期不能晚于结束日期`,
    );
  }

  const fields = (
    [
      ["project_id", props.projectId],
      ["start_date", props.startDate],
      ["end_date", props.endDate],
    ] as const
  ).filter(([, value]) => value !== "");

  for (let attempt = 0; ; attempt++) {
    try {
      const payload = await postOnce(endpoint, "/usage", fields, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        urlEncoded: true,
      });
      return usageOf(recordOf(payload.data));
    } catch (err) {
      const again = err instanceof SoMarkError && err.retryable;
      if (!again || attempt >= MAX_RETRIES) throw err;
    }
    await delay(backoffMs(attempt));
  }
}

function usageOf(data: Record<string, unknown>): UsageOutputProps {
  const usage = recordOf(data.usage);
  const projects = Array.isArray(usage.projects) ? usage.projects : [];
  return {
    remainingPaidPages: pagesOf(data.remaining_paid_pages),
    remainingFreePagesToday: pagesOf(data.remaining_free_pages_today),
    remainingFreePagesThisMonth: pagesOf(data.remaining_free_pages_this_month),
    // The API sends consumed_*; servers before 2026-12-10 sent total_pages.
    totalPages: pagesOf(usage.consumed_total_pages ?? usage.total_pages),
    projects: projects.map(recordOf).map((project) => ({
      projectId: textOf(project.project_id),
      projectName: textOf(project.project_name),
      totalPages: pagesOf(project.consumed_pages ?? project.total_pages),
    })),
  };
}
