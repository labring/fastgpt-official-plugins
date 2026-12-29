import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadMaxKBDocument,
  getMaxKBChunk,
  getMaxKBDocument,
  listMaxKBDatasets,
  searchMaxKBDataset,
  secretSchema,
  validateMaxKB,
} from "./src/client";

describe("maxkb external dataset plugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const secrets = secretSchema.parse({
    baseUrl: "http://maxkb.local:8080",
    apiKey: "maxkb-token",
    apiVersion: "v2",
    workspaceId: "default",
  });

  it("validates and lists MaxKB v2 datasets", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              code: 200,
              data: {
                records: [{ id: "mk-1", name: "FAQ", desc: "Support FAQ" }],
              },
            }),
            { status: 200 },
          ),
      ),
    );

    expect((await validateMaxKB(secrets)).ok).toBe(true);
    const list = await listMaxKBDatasets({ page: 1, pageSize: 20 }, secrets);
    expect(list.datasets).toEqual([
      { id: "mk-1", name: "FAQ", description: "Support FAQ" },
    ]);
  });

  it("executes hit_test and normalizes paragraph chunks", async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: [
              {
                id: "p-1",
                title: "Install",
                paragraph: "Deploy MaxKB with Docker.",
                similarity: 0.85,
                document_name: "install.pdf",
                document_id: "doc-1",
              },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchMaxKBDataset({ query: "deploy" }, secrets, "mk-1");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(res.chunks).toEqual([
      {
        id: "p-1",
        documentId: "doc-1",
        title: "Install",
        content: "Deploy MaxKB with Docker.",
        sourceName: "install.pdf",
        score: 0.85,
        metadata: { documentId: "doc-1" },
      },
    ]);
  });

  it("falls back to PUT on MaxKB v2.4.x Method Not Allowed, uses PUT directly on v1, and does not retry other errors", async () => {
    // MaxKB 2.4.1 返回 HTTP 200 + code=500 方法不允许 -> 回退 PUT 成功
    const v2FallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 500,
            message: 'Method "POST" not allowed.',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 200,
            data: [
              {
                id: "p-241",
                paragraph: "MaxKB 2.4.1 hit_test via PUT",
                similarity: 0.92,
                document_id: "doc-241",
              },
            ],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", v2FallbackFetch);

    const v2Res = await searchMaxKBDataset(
      { query: "orchid" },
      secrets,
      "mk-1",
    );
    expect(v2FallbackFetch).toHaveBeenCalledTimes(2);
    expect(v2FallbackFetch.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(v2FallbackFetch.mock.calls[1]?.[1]?.method).toBe("PUT");
    expect(v2Res.chunks[0]?.content).toBe("MaxKB 2.4.1 hit_test via PUT");

    // MaxKB v1 固定直接发 PUT，不发 POST
    const v1Secrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "v1-token",
      apiVersion: "v1",
    });
    const v1Fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 200,
          data: [{ id: "p-v1", paragraph: "MaxKB v1 PUT", similarity: 0.8 }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", v1Fetch);
    const v1Res = await searchMaxKBDataset({ query: "v1" }, v1Secrets, "ds-1");
    expect(v1Fetch).toHaveBeenCalledTimes(1);
    expect(v1Fetch.mock.calls[0]?.[1]?.method).toBe("PUT");
    expect(String(v1Fetch.mock.calls[0]?.[0])).toContain(
      "/api/dataset/ds-1/hit_test",
    );
    expect(v1Res.chunks[0]?.content).toBe("MaxKB v1 PUT");

    // 非方法不允许的业务异常（如知识库不存在或鉴权失败）不得重试 PUT
    const nonMethodErrFetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 500,
          message: "Knowledge base does not exist",
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", nonMethodErrFetch);
    await expect(
      searchMaxKBDataset({ query: "missing" }, secrets, "mk-missing"),
    ).rejects.toThrow("Knowledge base does not exist");
    expect(nonMethodErrFetch).toHaveBeenCalledTimes(1);
  });

  it("fetches paginated paragraphs via getMaxKBDocument for admin tokens and rejects chat- keys", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              code: 200,
              data: {
                total: 2,
                records: [
                  { id: "p-1", title: "Install", content: "Deploy MaxKB." },
                  { id: "p-2", title: "Config", content: "Configure env." },
                ],
              },
            }),
            { status: 200 },
          ),
      ),
    );

    const doc = await getMaxKBDocument(
      { documentId: "doc-1", page: 1, pageSize: 20 },
      secrets,
      "mk-1",
    );
    expect(doc).toEqual({
      kind: "chunks",
      documentId: "doc-1",
      chunks: [
        {
          id: "p-1",
          title: "Install",
          content: "Deploy MaxKB.",
          chunkIndex: 0,
        },
        {
          id: "p-2",
          title: "Config",
          content: "Configure env.",
          chunkIndex: 1,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
      hasMore: false,
    });

    const chatSecrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "chat-test-key",
    });
    await expect(
      getMaxKBDocument({ documentId: "doc-1" }, chatSecrets, "mk-1"),
    ).rejects.toThrow(
      "chat- API keys do not support full document paragraph reading",
    );
  });

  it("supports MaxKB v3 chat- user API key via knowledge_mcp and /chat/api/v3/knowledge/{id}/retrieve", async () => {
    const chatSecrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "chat-test-key",
    });

    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/chat/api/v3/knowledge_mcp")) {
          const headers = init?.headers as Record<string, string> | undefined;
          expect(headers?.Accept).toBe("application/json, text/event-stream");
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                structuredContent: {
                  knowledge: [
                    {
                      knowledge_id: "kb-v3",
                      name: "V3 Docs",
                      desc: "Public KB",
                    },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            knowledge_id: "kb-v3",
            hits: [
              {
                paragraph_id: "para-1",
                document_id: "doc-v3",
                title: "Auth",
                content: "Use chat- API key.",
                similarity: 0.91,
                citation: { knowledge_id: "kb-v3", document_name: "auth.md" },
              },
            ],
          }),
          { status: 200 },
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    expect((await validateMaxKB(chatSecrets)).ok).toBe(true);
    const listed = await listMaxKBDatasets({}, chatSecrets);
    expect(listed.datasets).toEqual([
      { id: "kb-v3", name: "V3 Docs", description: "Public KB" },
    ]);

    const search = await searchMaxKBDataset(
      { query: "auth" },
      chatSecrets,
      "kb-v3",
    );
    expect(search.chunks).toEqual([
      {
        id: "para-1",
        title: "Auth",
        content: "Use chat- API key.",
        sourceName: "auth.md",
        score: 0.91,
        metadata: { documentId: "doc-v3", datasetId: "kb-v3" },
      },
    ]);
  });

  it("throws when MaxKB v3 MCP returns isError=true", async () => {
    const chatSecrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "chat-bad-key",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                isError: true,
                content: [{ type: "text", text: "Invalid chat API key" }],
              },
            }),
            { status: 200 },
          ),
      ),
    );

    const validated = await validateMaxKB(chatSecrets);
    expect(validated.ok).toBe(false);
    expect(validated.message).toContain("Invalid chat API key");
    await expect(listMaxKBDatasets({}, chatSecrets)).rejects.toThrow(
      "Invalid chat API key",
    );
  });

  it("parses text/event-stream SSE responses from MaxKB v3 knowledge_mcp", async () => {
    const chatSecrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "chat-sse-key",
    });

    const sseBody = [
      "event: message",
      `data: ${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          structuredContent: {
            knowledge: [
              {
                knowledge_id: "kb-sse",
                name: "SSE KB",
                desc: "Returned over SSE",
              },
            ],
          },
        },
      })}`,
      "",
      "",
    ].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(sseBody, {
            status: 200,
            headers: { "content-type": "text/event-stream; charset=utf-8" },
          }),
      ),
    );

    const listed = await listMaxKBDatasets({}, chatSecrets);
    expect(listed.datasets).toEqual([
      { id: "kb-sse", name: "SSE KB", description: "Returned over SSE" },
    ]);
  });

  it("fetches single paragraph via getMaxKBChunk for admin tokens and rejects chat- keys", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 200,
          data: {
            id: "p-1",
            title: "Install",
            content: "Run docker compose up.",
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const chunk = await getMaxKBChunk(
      { documentId: "doc-1", chunkId: "p-1" },
      secrets,
      "mk-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "http://maxkb.local:8080/admin/api/workspace/default/knowledge/mk-1/document/doc-1/paragraph/p-1",
    );
    expect(chunk).toEqual({
      chunkId: "p-1",
      documentId: "doc-1",
      title: "Install",
      content: "Run docker compose up.",
    });

    const chatSecrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "chat-test-key",
    });
    await expect(
      getMaxKBChunk(
        { documentId: "doc-1", chunkId: "p-1" },
        chatSecrets,
        "mk-1",
      ),
    ).rejects.toThrow("chat- API keys do not support paragraph detail reading");
  });

  it("downloads original file via download_source_file for v2/v3 admin tokens and rejects chat- keys or v1", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(Buffer.from("%PDF-1.6-maxkb"), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition":
              "attachment; filename=%E6%89%8B%E5%86%8C.pdf",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 500,
            message:
              "File not exist. Only manually uploaded documents are supported",
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response("{}", {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": String(25 * 1024 * 1024),
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const file = await downloadMaxKBDocument(
      { documentId: "doc-1" },
      secrets,
      "mk-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "http://maxkb.local:8080/admin/api/workspace/default/knowledge/mk-1/document/doc-1/download_source_file",
    );
    expect(file).toEqual({
      documentId: "doc-1",
      filename: "手册.pdf",
      mimeType: "application/pdf",
      contentBase64: Buffer.from("%PDF-1.6-maxkb").toString("base64"),
    });

    await expect(
      downloadMaxKBDocument({ documentId: "doc-web" }, secrets, "mk-1"),
    ).rejects.toThrow("File not exist");

    await expect(
      downloadMaxKBDocument({ documentId: "doc-huge" }, secrets, "mk-1"),
    ).rejects.toThrow("exceeds maximum allowed size");

    const chatSecrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "chat-test-key",
    });
    await expect(
      downloadMaxKBDocument({ documentId: "doc-1" }, chatSecrets, "mk-1"),
    ).rejects.toThrow("chat- API keys do not support source file download");

    const v1Secrets = secretSchema.parse({
      baseUrl: "http://maxkb.local:8080",
      apiKey: "admin-v1-token",
      apiVersion: "v1",
    });
    await expect(
      downloadMaxKBDocument({ documentId: "doc-1" }, v1Secrets, "mk-1"),
    ).rejects.toThrow("MaxKB v1 API does not support source file download");
  });
});
