import { z } from "zod";
import { TINYFISH_SEARCH_URL, tinyfishRequest } from "../../../client";

const MAX_QUERY_LENGTH = 2000;
const REQUEST_TIMEOUT_MS = 60_000;

export const InputType = z.object({
  apiKey: z.string(),
  query: z.string().trim().min(1).max(MAX_QUERY_LENGTH),
  location: z.string().trim().optional(),
  language: z.string().trim().optional(),
});

export const SearchResultType = z.object({
  position: z.number().meta({
    title: "排名",
    "x-i18n": { title: { en: "Position", "zh-CN": "排名" } },
  }),
  url: z.string().meta({
    title: "链接",
    "x-i18n": { title: { en: "URL", "zh-CN": "链接" } },
  }),
  title: z.string().meta({
    title: "标题",
    "x-i18n": { title: { en: "Title", "zh-CN": "标题" } },
  }),
  snippet: z.string().meta({
    title: "摘要",
    "x-i18n": { title: { en: "Snippet", "zh-CN": "摘要" } },
  }),
  siteName: z
    .string()
    .optional()
    .meta({
      title: "网站名称",
      "x-i18n": { title: { en: "Site name", "zh-CN": "网站名称" } },
    }),
  date: z
    .string()
    .optional()
    .meta({
      title: "日期",
      "x-i18n": { title: { en: "Date", "zh-CN": "日期" } },
    }),
});

export const OutputType = z.object({
  results: z.array(SearchResultType),
});

type ApiSearchResult = {
  position?: number;
  site_name?: string;
  title?: string;
  snippet?: string;
  url?: string;
  date?: string;
};

export async function tool({
  apiKey,
  query,
  location,
  language,
}: z.infer<typeof InputType>): Promise<z.infer<typeof OutputType>> {
  const url = new URL(TINYFISH_SEARCH_URL);
  url.searchParams.set("query", query);
  if (location) {
    const code = /^[a-z]{2}$/i.test(location)
      ? location.toUpperCase()
      : location;
    url.searchParams.set("location", code);
  }
  if (language) url.searchParams.set("language", language.toLowerCase());

  const data = await tinyfishRequest<{ results?: unknown }>({
    apiKey,
    method: "GET",
    url: url.toString(),
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  const results = Array.isArray(data.results) ? data.results : [];

  return {
    results: results
      .filter(
        (item): item is ApiSearchResult =>
          Boolean(item) && typeof item === "object",
      )
      .map((item, index) => ({
        position: typeof item.position === "number" ? item.position : index + 1,
        url: item.url ?? "",
        title: item.title ?? "",
        snippet: item.snippet ?? "",
        ...(item.site_name ? { siteName: item.site_name } : {}),
        ...(item.date ? { date: item.date } : {}),
      })),
  };
}
