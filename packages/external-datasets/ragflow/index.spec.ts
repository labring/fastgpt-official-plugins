import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getRagFlowChunks,
  getRagFlowDocument,
  listRagFlowDatasets,
  searchRagFlowDataset,
  secretSchema,
  validateRagFlow,
} from "./src/client";

describe("ragflow external dataset plugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const secrets = secretSchema.parse({
    baseUrl: "http://ragflow.local",
    apiKey: "ragflow-secret",
  });

  it("checks code === 0 and lists datasets", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              code: 0,
              data: [
                { id: "rf-1", name: "Handbook", description: "Ops manual" },
              ],
            }),
            { status: 200 },
          ),
      ),
    );

    expect((await validateRagFlow(secrets)).ok).toBe(true);
    const list = await listRagFlowDatasets({ page: 1, pageSize: 20 }, secrets);
    expect(list.datasets).toEqual([
      { id: "rf-1", name: "Handbook", description: "Ops manual" },
    ]);
  });

  it("throws when RAGFlow returns non-zero business error code on HTTP 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(
          async () =>
            new Response(
              JSON.stringify({ code: 109, message: "Authentication error" }),
              { status: 200 },
            ),
        ),
    );

    await expect(
      searchRagFlowDataset({ query: "hello" }, secrets, "rf-1"),
    ).rejects.toThrow("Authentication error");
  });

  it("maps RAGFlow retrieval chunks to standard format", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              code: 0,
              data: {
                chunks: [
                  {
                    id: "chunk-1",
                    content: "RAGFlow hybrid search content",
                    document_keyword: "manual.pdf",
                    document_id: "doc-1",
                    kb_id: "rf-1",
                    similarity: 0.95,
                  },
                ],
              },
            }),
            { status: 200 },
          ),
      ),
    );

    const res = await searchRagFlowDataset(
      { query: "hybrid" },
      secrets,
      "rf-1",
    );
    expect(res.chunks).toEqual([
      {
        id: "chunk-1",
        documentId: "doc-1",
        content: "RAGFlow hybrid search content",
        sourceName: "manual.pdf",
        score: 0.95,
        metadata: { kbId: "rf-1" },
      },
    ]);
  });

  it("fetches paginated document chunks via getRagFlowDocument", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              code: 0,
              data: {
                doc: { id: "doc-1", name: "manual.pdf" },
                total: 25,
                chunks: [
                  {
                    id: "chunk-1",
                    content: "Section 1 content",
                    important_keywords: ["ragflow"],
                  },
                ],
              },
            }),
            { status: 200 },
          ),
      ),
    );

    const doc = await getRagFlowDocument(
      { documentId: "doc-1", page: 1, pageSize: 20 },
      secrets,
      "rf-1",
    );
    expect(doc).toEqual({
      kind: "chunks",
      documentId: "doc-1",
      title: "manual.pdf",
      chunks: [
        {
          id: "chunk-1",
          content: "Section 1 content",
          chunkIndex: 0,
          metadata: { importantKeywords: ["ragflow"] },
        },
      ],
      total: 25,
      page: 1,
      pageSize: 20,
      hasMore: true,
    });
  });

  it("fetches single chunk via direct route and falls back to ?id= filter on 404", async () => {
    const directFetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            chunk: {
              id: "chunk-9",
              document_id: "doc-1",
              content: "Direct chunk text",
              important_keywords: ["k1"],
            },
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", directFetch);

    const directChunk = await getRagFlowChunks(
      { items: [{ documentId: "doc-1", chunkId: "chunk-9" }] },
      secrets,
      "rf-1",
    );
    expect(directChunk.items).toEqual([
      {
        status: "ok",
        chunkId: "chunk-9",
        documentId: "doc-1",
        content: "Direct chunk text",
      },
    ]);

    const fallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 0,
            data: {
              doc: { id: "doc-1", name: "manual.pdf" },
              chunks: [{ id: "chunk-9", content: "Filtered chunk text" }],
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fallbackFetch);

    const fallbackChunk = await getRagFlowChunks(
      { items: [{ documentId: "doc-1", chunkId: "chunk-9" }] },
      secrets,
      "rf-1",
    );
    expect(String(fallbackFetch.mock.calls[1]?.[0])).toContain(
      "/datasets/rf-1/documents/doc-1/chunks?id=chunk-9&page=1&page_size=1",
    );
    expect(fallbackChunk.items).toEqual([
      {
        status: "ok",
        chunkId: "chunk-9",
        documentId: "doc-1",
        content: "Filtered chunk text",
      },
    ]);

    // 若旧版 RAGFlow 忽略 ?id= 返回了不匹配的 chunk，绝不能静默误返回第一条分块。
    const mismatchedFallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 0,
            data: {
              chunks: [{ id: "chunk-other", content: "Wrong chunk text" }],
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", mismatchedFallbackFetch);
    await expect(
      getRagFlowChunks(
        { items: [{ documentId: "doc-1", chunkId: "chunk-missing" }] },
        secrets,
        "rf-1",
      ),
    ).resolves.toMatchObject({ items: [{ status: "not_found" }] });

    // RAGFlow 0.20.5 单块路由返回 HTTP 200 + code=100 MethodNotAllowed 405 时自动回退到 ?id= 过滤查询
    const envelope405FallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 100,
            message:
              "<class 'werkzeug.exceptions.MethodNotAllowed'>: 405 Method Not Allowed: The method is not allowed for the requested URL.",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 0,
            data: {
              doc: { id: "doc-1", name: "manual.pdf" },
              chunks: [{ id: "chunk-205", content: "RAGFlow 0.20.5 chunk" }],
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", envelope405FallbackFetch);
    const chunk205 = await getRagFlowChunks(
      { items: [{ documentId: "doc-1", chunkId: "chunk-205" }] },
      secrets,
      "rf-1",
    );
    expect(envelope405FallbackFetch).toHaveBeenCalledTimes(2);
    expect(chunk205.items).toEqual([
      {
        status: "ok",
        chunkId: "chunk-205",
        documentId: "doc-1",
        content: "RAGFlow 0.20.5 chunk",
      },
    ]);

    // 非路由不支持错误（例如鉴权失败 code=109 或内部 code=100 异常）不得重试回退
    const authErrFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 109, message: "Authentication error" }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", authErrFetch);
    await expect(
      getRagFlowChunks(
        { items: [{ documentId: "doc-1", chunkId: "chunk-9" }] },
        secrets,
        "rf-1",
      ),
    ).resolves.toMatchObject({ items: [{ status: "error" }] });
    expect(authErrFetch).toHaveBeenCalledTimes(1);

    for (const message of [
      "Elasticsearch timeout",
      "ModelNotFound: failed loading embedding",
      "Model NotFound: failed loading embedding",
      "NotFound: embedding model is unavailable",
    ]) {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ code: 100, message }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        getRagFlowChunks(
          { items: [{ documentId: "doc-1", chunkId: "chunk-9" }] },
          secrets,
          "rf-1",
        ),
      ).resolves.toMatchObject({ items: [{ status: "error" }] });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });
});
