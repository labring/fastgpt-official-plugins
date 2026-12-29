import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mysql: {
    createConnection: vi.fn(),
    execute: vi.fn(),
    end: vi.fn(),
  },
  pg: {
    clientConfigs: [] as Record<string, unknown>[],
    connect: vi.fn(),
    query: vi.fn(),
    end: vi.fn(),
  },
  oracle: {
    NUMBER: 1,
    DATE: 2,
    OUT_FORMAT_OBJECT: 3,
    fetchAsString: [] as unknown[],
    outFormat: 0,
    createPool: vi.fn(),
  },
  fetch: vi.fn(),
}));

vi.mock("mysql2/promise", () => ({
  default: mocks.mysql,
}));

vi.mock("pg", () => ({
  Client: class MockPgClient {
    constructor(config: Record<string, unknown>) {
      mocks.pg.clientConfigs.push(config);
    }
    connect = mocks.pg.connect;
    query = mocks.pg.query;
    end = mocks.pg.end;
  },
}));

vi.mock("oracledb", () => ({
  default: mocks.oracle,
}));

import { main as clickhouseMain } from "../children/clickhouse/src";
import { main as mysqlMain } from "../children/mysql/src";
import { main as oracleMain } from "../children/oracle/src";
import { main as postgresqlMain } from "../children/postgresql/src";
import { getSqlServerOptions } from "../children/sqlserver/src";
import dbopsToolSet from "../index";
import { BaseSQLDbInputSchema } from "../types";

describe("dbops connection configuration", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.mysql.createConnection.mockResolvedValue({
      execute: mocks.mysql.execute,
      end: mocks.mysql.end,
    });
    mocks.mysql.execute.mockResolvedValue([[]]);
    mocks.mysql.end.mockResolvedValue(undefined);

    mocks.pg.clientConfigs.length = 0;
    mocks.pg.connect.mockResolvedValue(undefined);
    mocks.pg.query.mockResolvedValue({ rows: [] });
    mocks.pg.end.mockResolvedValue(undefined);

    mocks.oracle.createPool.mockResolvedValue({
      getConnection: vi.fn().mockResolvedValue({
        execute: vi.fn().mockResolvedValue({ rows: [], metaData: [] }),
        close: vi.fn().mockResolvedValue(undefined),
      }),
      close: vi.fn().mockResolvedValue(undefined),
    });

    mocks.fetch.mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", mocks.fetch);
  });

  it("defaults SSL to false for existing configurations", () => {
    const result = BaseSQLDbInputSchema.parse({
      sql: "SELECT 1",
      host: "localhost",
      port: 5432,
      username: "user",
      password: "password",
    });

    expect(result.ssl).toBe(false);
  });

  it("enables TLS in MySQL", async () => {
    await mysqlMain({
      ...baseInput(),
      charset: "utf8mb4",
      timezone: "+00:00",
    });

    expect(mocks.mysql.createConnection).toHaveBeenCalledWith(
      expect.objectContaining({ disableEval: true, ssl: {} }),
    );
  });

  it("enables SSL in PostgreSQL", async () => {
    await postgresqlMain(baseInput());

    expect(mocks.pg.clientConfigs).toEqual([
      expect.objectContaining({
        host: "db.example.com",
        port: 5432,
        database: "app",
        user: "user",
        password: "password",
        connectionTimeoutMillis: 30000,
        ssl: true,
      }),
    ]);
    expect(mocks.pg.connect).toHaveBeenCalledOnce();
    expect(mocks.pg.query).toHaveBeenCalledWith("SELECT 1");
    expect(mocks.pg.end).toHaveBeenCalledOnce();
  });

  it("enables encryption in SQL Server", () => {
    expect(getSqlServerOptions(undefined, true)).toEqual({
      trustServerCertificate: true,
      encrypt: true,
    });
  });

  it("enables certificate matching in Oracle", async () => {
    await oracleMain({
      sql: "SELECT 1",
      connectString: "db.example.com:1521/service",
      username: "user",
      password: "password",
      maxConnections: 10,
      connectionTimeout: 30000,
      ssl: true,
    });

    expect(mocks.oracle.createPool).toHaveBeenCalledWith(
      expect.objectContaining({ sslServerDNMatch: true }),
    );
  });

  it("builds the Oracle connect string from shared connection fields", async () => {
    const handler = dbopsToolSet.getToolHandler("oracle");

    expect(handler).toBeDefined();
    await handler?.handler(
      { sql: "SELECT 1" },
      {
        secrets: {
          database: "ORCLPDB1",
          host: "10.0.0.8",
          port: 1521,
          username: "user",
          password: "password",
          ssl: false,
          maxConnections: "10",
          connectionTimeout: "30000",
        },
        systemVar: {} as never,
        invoke: {} as never,
        streamResponse: vi.fn(),
      },
    );

    expect(mocks.oracle.createPool).toHaveBeenCalledWith(
      expect.objectContaining({
        connectString: "10.0.0.8:1521/ORCLPDB1",
      }),
    );
  });

  it.each([
    {
      host: "clickhouse.example.com",
      ssl: false,
      expectedUrl: "http://clickhouse.example.com:8123",
    },
    {
      host: "clickhouse.example.com",
      ssl: true,
      expectedUrl: "https://clickhouse.example.com:8123",
    },
    {
      host: "clickhouse.example.com",
      ssl: undefined,
      expectedUrl: "http://clickhouse.example.com:8123",
    },
    { host: "::1", ssl: false, expectedUrl: "http://[::1]:8123" },
  ])("builds the ClickHouse URL from saved connection fields ($host, ssl: $ssl)", async ({
    host,
    ssl,
    expectedUrl,
  }) => {
    const handler = dbopsToolSet.getToolHandler("clickhouse");

    expect(handler).toBeDefined();
    const output = await handler?.handler(
      { sql: "SELECT 1 AS test" },
      {
        secrets: {
          host,
          port: 8123,
          database: "test_db",
          username: "test_user",
          password: "test_password",
          ...(ssl === undefined ? {} : { ssl }),
        },
        systemVar: {} as never,
        invoke: {} as never,
        streamResponse: vi.fn(),
      },
    );

    expect(mocks.fetch).toHaveBeenCalledWith(
      expectedUrl,
      expect.objectContaining({
        method: "POST",
        body: "SELECT 1 AS test",
        headers: expect.objectContaining({
          "Content-Type": "text/plain; charset=utf-8",
          "X-ClickHouse-User": "test_user",
          "X-ClickHouse-Key": "test_password",
          "X-ClickHouse-Format": "JSON",
        }),
      }),
    );
    expect(output).toEqual({ result: { data: [] } });
  });

  it("handles empty ClickHouse response body and surfaces HTTP errors", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response("", { status: 200 }));
    const emptyOutput = await clickhouseMain({
      ...baseInput(),
      url: "http://clickhouse.example.com:8123",
      ssl: false,
    });
    expect(emptyOutput).toEqual({ result: {} });

    mocks.fetch.mockResolvedValueOnce(
      new Response("Code: 60. DB::Exception: Table does not exist", {
        status: 404,
      }),
    );
    await expect(
      clickhouseMain({
        ...baseInput(),
        url: "http://clickhouse.example.com:8123",
        ssl: false,
      }),
    ).rejects.toThrow("ClickHouse SQL execution error: Code: 60.");
  });

  it.each([
    "host",
    "port",
  ])("rejects ClickHouse connection settings without %s", async (field) => {
    const handler = dbopsToolSet.getToolHandler("clickhouse");

    expect(handler).toBeDefined();
    await expect(
      handler?.handler(
        { sql: "SELECT 1 AS test" },
        {
          secrets: {
            host: "clickhouse.example.com",
            port: 8123,
            database: "test_db",
            username: "test_user",
            password: "test_password",
            [field]: undefined,
          },
          systemVar: {} as never,
          invoke: {} as never,
          streamResponse: vi.fn(),
        },
      ),
    ).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: [field] })],
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps an existing ClickHouse URL from saved secrets", async () => {
    const handler = dbopsToolSet.getToolHandler("clickhouse");

    expect(handler).toBeDefined();
    await handler?.handler(
      { sql: "SELECT 1 AS test" },
      {
        secrets: {
          url: "http://legacy.example.com:8123",
          database: "test_db",
          username: "test_user",
          password: "test_password",
          ssl: false,
        },
        systemVar: {} as never,
        invoke: {} as never,
        streamResponse: vi.fn(),
      },
    );

    expect(mocks.fetch).toHaveBeenCalledWith(
      "http://legacy.example.com:8123",
      expect.objectContaining({ method: "POST", body: "SELECT 1 AS test" }),
    );
  });

  it("uses HTTPS for ClickHouse when SSL is enabled", async () => {
    await clickhouseMain({
      ...baseInput(),
      url: "http://clickhouse.example.com:8123",
    });

    expect(mocks.fetch).toHaveBeenCalledWith(
      "https://clickhouse.example.com:8123",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("accepts array and object query results in child outputSchema", async () => {
    for (const childId of [
      "clickhouse",
      "mysql",
      "oracle",
      "postgresql",
      "sqlserver",
    ] as const) {
      const handler = dbopsToolSet.getToolHandler(childId);
      expect(handler).toBeDefined();
      await expect(
        handler?.outputSchema.parseAsync({ result: [{ answer: 42 }] }),
      ).resolves.toEqual({ result: [{ answer: 42 }] });
      await expect(
        handler?.outputSchema.parseAsync({
          result: { rows: [{ answer: 42 }], metaData: [] },
        }),
      ).resolves.toEqual({
        result: { rows: [{ answer: 42 }], metaData: [] },
      });
    }
  });
});

function baseInput() {
  return {
    sql: "SELECT 1",
    host: "db.example.com",
    port: 5432,
    database: "app",
    username: "user",
    password: "password",
    maxConnections: 10,
    connectionTimeout: 30000,
    ssl: true,
  };
}
