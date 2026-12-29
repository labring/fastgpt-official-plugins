import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadRagFlowDocument,
  getRagFlowChunk,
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
        metadata: { documentId: "doc-1", kbId: "rf-1" },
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

    const directChunk = await getRagFlowChunk(
      { documentId: "doc-1", chunkId: "chunk-9" },
      secrets,
      "rf-1",
    );
    expect(directChunk).toEqual({
      chunkId: "chunk-9",
      documentId: "doc-1",
      content: "Direct chunk text",
      metadata: { importantKeywords: ["k1"] },
    });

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

    const fallbackChunk = await getRagFlowChunk(
      { documentId: "doc-1", chunkId: "chunk-9" },
      secrets,
      "rf-1",
    );
    expect(String(fallbackFetch.mock.calls[1]?.[0])).toContain(
      "/datasets/rf-1/documents/doc-1/chunks?id=chunk-9&page=1&page_size=1",
    );
    expect(fallbackChunk).toEqual({
      chunkId: "chunk-9",
      documentId: "doc-1",
      content: "Filtered chunk text",
      sourceName: "manual.pdf",
    });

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
      getRagFlowChunk(
        { documentId: "doc-1", chunkId: "chunk-missing" },
        secrets,
        "rf-1",
      ),
    ).rejects.toThrow("404");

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
    const chunk205 = await getRagFlowChunk(
      { documentId: "doc-1", chunkId: "chunk-205" },
      secrets,
      "rf-1",
    );
    expect(envelope405FallbackFetch).toHaveBeenCalledTimes(2);
    expect(chunk205).toEqual({
      chunkId: "chunk-205",
      documentId: "doc-1",
      content: "RAGFlow 0.20.5 chunk",
      sourceName: "manual.pdf",
    });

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
      getRagFlowChunk(
        { documentId: "doc-1", chunkId: "chunk-9" },
        secrets,
        "rf-1",
      ),
    ).rejects.toThrow("Authentication error");
    expect(authErrFetch).toHaveBeenCalledTimes(1);

    const generic100Fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 100, message: "Elasticsearch timeout" }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", generic100Fetch);
    await expect(
      getRagFlowChunk(
        { documentId: "doc-1", chunkId: "chunk-9" },
        secrets,
        "rf-1",
      ),
    ).rejects.toThrow("Elasticsearch timeout");
    expect(generic100Fetch).toHaveBeenCalledTimes(1);
  });

  it("downloads original binary file and detects RAGFlow HTTP 200 JSON error envelopes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(Buffer.from("%PDF-1.5-ragflow"), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition":
              "attachment; filename*=UTF-8''%E6%89%8B%E5%86%8C.pdf",
          },
        }),
      ),
    );

    const file = await downloadRagFlowDocument(
      { documentId: "doc-1" },
      secrets,
      "rf-1",
    );
    expect(file).toEqual({
      documentId: "doc-1",
      filename: "手册.pdf",
      mimeType: "application/pdf",
      contentBase64: Buffer.from("%PDF-1.5-ragflow").toString("base64"),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 102, message: "Document not found" }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );
    await expect(
      downloadRagFlowDocument({ documentId: "missing" }, secrets, "rf-1"),
    ).rejects.toThrow("Document not found");

    // application/json 响应同样受有界大小上限保护，按 Content-Length 立即拒绝超大文件。
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response("{}", {
          status: 200,
          headers: {
            "content-type": "application/json",
            "content-length": String(25 * 1024 * 1024),
          },
        }),
      ),
    );
    await expect(
      downloadRagFlowDocument({ documentId: "huge-json" }, secrets, "rf-1"),
    ).rejects.toThrow("exceeds maximum allowed size");
  });
});
