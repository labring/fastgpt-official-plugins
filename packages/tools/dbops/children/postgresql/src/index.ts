import type { Duplex } from "node:stream";
import { Client } from "pg";
import type { PostgreSQLInputType, SQLDbOutputType } from "../../../types";
import {
  CloudflareSocket,
  isCloudflareWorkerRuntime,
} from "./cloudflare-socket";

export async function main({
  host,
  port,
  username,
  password,
  database,
  sql: _sql,
  connectionTimeout,
  ssl,
}: PostgreSQLInputType): Promise<SQLDbOutputType> {
  const client = new Client({
    host,
    port,
    database,
    user: username,
    password,
    connectionTimeoutMillis: connectionTimeout,
    ssl,
    ...(isCloudflareWorkerRuntime()
      ? { stream: () => new CloudflareSocket(ssl) as unknown as Duplex }
      : {}),
  });

  try {
    await client.connect();
    const queryResult = await client.query(_sql);
    const result = Array.isArray(queryResult)
      ? queryResult.map((item) => item.rows)
      : queryResult.rows;
    return { result };
  } catch (error: unknown) {
    if (error instanceof Error) {
      return Promise.reject(
        Error(`PostgreSQL SQL execution error: ${error.message}`),
      );
    }
    return Promise.reject(
      Error("PostgreSQL SQL execution error: An unknown error occurred"),
    );
  } finally {
    await client.end().catch(() => {});
  }
}
