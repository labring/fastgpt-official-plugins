import type { ClickHouseInputType, SQLDbOutputType } from "../../../types";

export async function main({
  url,
  username,
  password,
  database,
  sql: _sql,
  connectionTimeout,
  ssl,
}: ClickHouseInputType): Promise<SQLDbOutputType> {
  try {
    const endpoint = getClickHouseUrl(url, ssl);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-ClickHouse-User": username,
        "X-ClickHouse-Key": password,
        "X-ClickHouse-Database": database,
        "X-ClickHouse-Format": "JSON",
      },
      body: _sql,
      signal: AbortSignal.timeout(connectionTimeout),
    });

    if (!response.ok) {
      const errText = (await response.text().catch(() => "")).trim();
      throw new Error(
        errText || `HTTP ${response.status} ${response.statusText}`.trim(),
      );
    }

    const text = (await response.text()).trim();
    const result = text ? JSON.parse(text) : {};
    return { result };
  } catch (error: unknown) {
    if (error instanceof Error) {
      return Promise.reject(
        Error(`ClickHouse SQL execution error: ${error.message}`),
      );
    }
    return Promise.reject(
      Error("ClickHouse SQL execution error: An unknown error occurred"),
    );
  }
}

function getClickHouseUrl(url: string, ssl: boolean): string {
  return ssl ? url.replace(/^http:/i, "https:") : url;
}
