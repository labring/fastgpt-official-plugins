const CLIENT_NAME = "fastgpt";

export const TINYFISH_SEARCH_URL = "https://api.search.tinyfish.ai";
export const TINYFISH_FETCH_URL = "https://api.fetch.tinyfish.ai";

type RequestOptions = {
  apiKey: string;
  method: "GET" | "POST";
  url: string;
  body?: Record<string, unknown>;
  timeoutMs: number;
};

function errorMessage(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string") return message;
  }
  if (typeof record.message === "string") return record.message;
  return undefined;
}

export async function tinyfishRequest<T>({
  apiKey,
  method,
  url,
  body,
  timeoutMs,
}: RequestOptions): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        "X-API-Key": apiKey,
        "X-TF-Client-Name": CLIENT_NAME,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      // A redirect would forward X-API-Key to another origin.
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const cause = (error as { cause?: { message?: unknown } }).cause?.message;
    const message =
      typeof cause === "string" ? cause : (error as Error).message;
    throw new Error(`TinyFish request failed: ${message}`);
  }
  const data = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    throw new Error(
      `TinyFish API error ${response.status}: ${errorMessage(data) || response.statusText || "Unknown error"}`,
    );
  }

  return (data ?? {}) as T;
}
