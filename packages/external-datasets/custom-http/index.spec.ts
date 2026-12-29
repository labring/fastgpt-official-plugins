import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadCustomHttpDocument,
  getCustomHttpChunk,
  getCustomHttpDocument,
  listCustomHttpDatasets,
  searchCustomHttp,
  secretSchema,
  validateCustomHttp,
} from "./src/client";

describe("custom-http external dataset plugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const secrets = secretSchema.parse({
    baseUrl: "https://kb.internal.example.com/api/v1/",
    authHeaderName: "Authorization",
    authHeaderValue: "Bearer secret-token",
    extraHeadersJson: '{"X-Tenant":"acme"}',
  });

  it("validates connectivity and lists datasets via GET /datasets", async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            datasets: [
              { id: "ds-1", name: "Engineering Wiki", description: "Internal" },
            ],
            hasMore: true,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect((await validateCustomHttp(secrets)).ok).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://kb.internal.example.com/api/v1/datasets?page=1&pageSize=1",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      "X-Tenant": "acme",
      Authorization: "Bearer secret-token",
    });

    const list = await listCustomHttpDatasets(
      { page: 2, pageSize: 10, keyword: "eng" },
      secrets,
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      "https://kb.internal.example.com/api/v1/datasets?page=2&pageSize=10&keyword=eng",
    );
    expect(list).toEqual({
      datasets: [
        { id: "ds-1", name: "Engineering Wiki", description: "Internal" },
      ],
      hasMore: true,
    });
  });

  it("searches via POST /datasets/{datasetId}/search and filters unsafe sourceUrl", async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            requestId: "req-1",
            chunks: [
              {
                id: "c1",
                documentId: "doc-1",
                content: "Safe content",
                sourceName: "wiki",
                sourceUrl: "https://wiki.example.com/doc/1",
                score: 0.77,
                chunkIndex: 0,
              },
              {
                id: "c2",
                documentId: "doc-2",
                content: "XSS url stripped",
                sourceUrl: "javascript:alert(1)",
              },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCustomHttp(
      { query: "safe", topK: 5, filter: { env: "prod" } },
      secrets,
      "ds-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://kb.internal.example.com/api/v1/datasets/ds-1/search",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      "Content-Type": "application/json",
      "X-Tenant": "acme",
      Authorization: "Bearer secret-token",
    });
    expect(res.requestId).toBe("req-1");
    expect(res.chunks).toHaveLength(2);
    expect(res.chunks[0]).toEqual({
      id: "c1",
      documentId: "doc-1",
      content: "Safe content",
      sourceName: "wiki",
      sourceUrl: "https://wiki.example.com/doc/1",
      score: 0.77,
      chunkIndex: 0,
    });
    expect(res.chunks[1]?.sourceUrl).toBeUndefined();

    await expect(
      searchCustomHttp({ query: "missing id" }, secrets),
    ).rejects.toThrow("remoteDatasetId is required");
  });

  it("supports chunks, text, and safe url responses in getCustomHttpDocument", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            kind: "chunks",
            documentId: "doc-1",
            title: "Guide.md",
            sourceUrl: "https://wiki.example.com/doc/1",
            total: 12,
            page: 1,
            pageSize: 2,
            hasMore: true,
            chunks: [
              { id: "c1", content: "Part 1", chunkIndex: 0 },
              { id: "c2", content: "Part 2", chunkIndex: 1 },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            kind: "text",
            documentId: "doc-2",
            title: "Readme",
            mimeType: "text/markdown",
            content: "# Hello",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            kind: "url",
            documentId: "doc-3",
            title: "External",
            url: "javascript:alert(1)",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            kind: "text",
            documentId: "other-doc",
            content: "Wrong doc",
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const chunksDoc = await getCustomHttpDocument(
      { documentId: "doc-1", page: 1, pageSize: 2, chunkId: "c1" },
      secrets,
      "ds-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://kb.internal.example.com/api/v1/datasets/ds-1/documents/doc-1?page=1&pageSize=2&chunkId=c1",
    );
    expect(chunksDoc).toEqual({
      kind: "chunks",
      documentId: "doc-1",
      title: "Guide.md",
      sourceUrl: "https://wiki.example.com/doc/1",
      chunks: [
        { id: "c1", content: "Part 1", chunkIndex: 0 },
        { id: "c2", content: "Part 2", chunkIndex: 1 },
      ],
      total: 12,
      page: 1,
      pageSize: 2,
      hasMore: true,
    });

    const textDoc = await getCustomHttpDocument(
      { documentId: "doc-2" },
      secrets,
      "ds-1",
    );
    expect(textDoc).toEqual({
      kind: "text",
      documentId: "doc-2",
      title: "Readme",
      mimeType: "text/markdown",
      content: "# Hello",
    });

    await expect(
      getCustomHttpDocument({ documentId: "doc-3" }, secrets, "ds-1"),
    ).rejects.toThrow("unsafe or invalid preview URL");

    await expect(
      getCustomHttpDocument({ documentId: "doc-4" }, secrets, "ds-1"),
    ).rejects.toThrow("mismatched id");
  });

  it("fetches single chunk via getCustomHttpChunk and rejects mismatched identity", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            chunkId: "c1",
            documentId: "doc-1",
            content: "Live chunk content",
            title: "Section 1",
            sourceName: "guide.md",
            chunkIndex: 2,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            chunkId: "c-other",
            documentId: "doc-1",
            content: "Wrong chunk",
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const chunk = await getCustomHttpChunk(
      { documentId: "doc-1", chunkId: "c1" },
      secrets,
      "ds-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://kb.internal.example.com/api/v1/datasets/ds-1/documents/doc-1/chunks/c1",
    );
    expect(chunk).toEqual({
      chunkId: "c1",
      documentId: "doc-1",
      content: "Live chunk content",
      title: "Section 1",
      sourceName: "guide.md",
      chunkIndex: 2,
    });

    await expect(
      getCustomHttpChunk(
        { documentId: "doc-1", chunkId: "c1" },
        secrets,
        "ds-1",
      ),
    ).rejects.toThrow("mismatched chunkId");
  });

  it("downloads original binary file with size guard and UTF-8 filename parsing", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(Buffer.from("%PDF-1.7-custom"), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition":
              "attachment; filename*=UTF-8''%E6%89%8B%E5%86%8C.pdf",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response("oversized", {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "content-length": String(25 * 1024 * 1024),
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const file = await downloadCustomHttpDocument(
      { documentId: "doc-1" },
      secrets,
      "ds-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://kb.internal.example.com/api/v1/datasets/ds-1/documents/doc-1/download",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      "X-Tenant": "acme",
      Authorization: "Bearer secret-token",
    });
    expect(file).toEqual({
      documentId: "doc-1",
      filename: "手册.pdf",
      mimeType: "application/pdf",
      contentBase64: Buffer.from("%PDF-1.7-custom").toString("base64"),
    });

    await expect(
      downloadCustomHttpDocument({ documentId: "huge" }, secrets, "ds-1"),
    ).rejects.toThrow("exceeds maximum allowed size");
  });
});
