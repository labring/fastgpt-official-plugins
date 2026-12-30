import { parseStringPromise } from "xml2js";

export type ArxivFeedResponse = {
  feed?: {
    entry?: unknown;
  };
};

export async function fetchArxivFeed(url: string): Promise<ArxivFeedResponse> {
  const response = await fetch(url);
  const body = await response.text();
  const trimmed = body.trim();

  if (
    response.status === 429 ||
    /rate\s*exceeded|too\s*many\s*requests/i.test(trimmed)
  ) {
    throw new Error(
      "ArXiv API rate limit exceeded; please retry after a few seconds (ArXiv 请求频率超限，请稍后重试)",
    );
  }

  if (!response.ok) {
    const snippet = trimmed.slice(0, 200) || response.statusText;
    throw new Error(
      `ArXiv API request failed with HTTP ${response.status}: ${snippet}`,
    );
  }

  if (!trimmed.startsWith("<")) {
    throw new Error(
      `ArXiv API returned unexpected non-XML response: ${trimmed.slice(0, 200)}`,
    );
  }

  const parsed = (await parseStringPromise(body, {
    explicitArray: false,
  })) as ArxivFeedResponse | null;

  if (!parsed?.feed) {
    throw new Error(
      "ArXiv API returned malformed XML without a <feed> element",
    );
  }

  return parsed;
}
