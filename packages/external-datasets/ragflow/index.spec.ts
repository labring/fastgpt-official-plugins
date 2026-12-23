import { afterEach, describe, expect, it, vi } from "vitest";
import {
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
});
