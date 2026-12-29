import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getDifyChunks,
  getDifyDocument,
  listDifyDatasets,
  searchDifyDataset,
  secretSchema,
  validateDify,
} from "./src/client";

describe("dify external dataset plugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const secrets = secretSchema.parse({
    baseUrl: "https://api.dify.ai/v1/",
    apiKey: "dataset-secret",
  });

  it("validates connectivity and lists datasets", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              data: [
                { id: "kb-1", name: "Product Docs", description: "API guides" },
              ],
              has_more: false,
            }),
            { status: 200 },
          ),
      ),
    );

    const validation = await validateDify(secrets);
    expect(validation.ok).toBe(true);

    const list = await listDifyDatasets({ page: 1, pageSize: 10 }, secrets);
    expect(list).toEqual({
      datasets: [
        { id: "kb-1", name: "Product Docs", description: "API guides" },
      ],
      hasMore: false,
    });
  });

  it("reuses Dify dataset defaults by sending query only and appends Q&A answer", async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            records: [
              {
                score: 0.88,
                segment: {
                  id: "seg-1",
                  position: 1,
                  document_id: "doc-1",
                  content: "FastGPT supports external datasets.",
                  answer: "Read-only real-time retrieval.",
                  document: {
                    name: "guide.md",
                    data_source_type: "upload_file",
                  },
                },
              },
              {
                score: null,
                segment: {
                  id: "seg-2",
                  content: "No score chunk",
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchDifyDataset({ query: "external" }, secrets, "kb-1");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      query: "external",
    });
    expect(res.chunks).toHaveLength(2);
    expect(res.chunks[0]).toMatchObject({
      id: "seg-1",
      documentId: "doc-1",
      content:
        "FastGPT supports external datasets.\n\nRead-only real-time retrieval.",
      sourceName: "guide.md",
      score: 0.88,
      chunkIndex: 1,
    });
    expect(res.chunks[1]?.score).toBeUndefined();
  });

  it("fetches paginated document segments via getDifyDocument", async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: "seg-1",
                position: 1,
                content: "Paragraph 1",
                answer: "Answer 1",
                keywords: ["intro"],
              },
              {
                id: "seg-2",
                position: 2,
                content: "Paragraph 2",
              },
            ],
            has_more: true,
            total: 10,
            page: 1,
            limit: 2,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const doc = await getDifyDocument(
      { documentId: "doc-1", page: 1, pageSize: 2 },
      secrets,
      "kb-1",
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/datasets/kb-1/documents/doc-1/segments?page=1&limit=2",
    );
    expect(doc).toEqual({
      kind: "chunks",
      documentId: "doc-1",
      chunks: [
        {
          id: "seg-1",
          content: "Paragraph 1\n\nAnswer 1",
          chunkIndex: 1,
          metadata: { keywords: ["intro"] },
        },
        {
          id: "seg-2",
          content: "Paragraph 2",
          chunkIndex: 2,
        },
      ],
      total: 10,
      page: 1,
      pageSize: 2,
      hasMore: true,
    });
  });

  it("keeps valid Q&A and isolates missing, wrong-identity and failed segments", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: {
            id: "a",
            document_id: "doc",
            content: "Question",
            answer: "Answer",
          },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        Response.json({ data: { id: "wrong", content: "wrong segment" } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", request);
    const refs = ["a", "b", "c", "d"].map((chunkId) => ({
      documentId: "doc",
      chunkId,
    }));
    const { items } = await getDifyChunks({ items: refs }, secrets, "kb-1");
    expect(items).toEqual([
      { ...refs[0], status: "ok", content: "Question\n\nAnswer" },
      { ...refs[1], status: "not_found" },
      { ...refs[2], status: "error" },
      { ...refs[3], status: "error" },
    ]);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it.each([
    404, 405,
  ])("resolves a signed URL via upload-file only on %s without fetching the file", async (status) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(
        Response.json({ download_url: "/files/report?sig=test" }),
      );
    vi.stubGlobal("fetch", request);
    const res = await getDifyDocument({ documentId: "doc-1" }, secrets, "kb-1");
    expect(res).toMatchObject({
      kind: "chunks",
      sourceUrl: "https://api.dify.ai/files/report?sig=test",
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2]?.[0]).toMatch(/upload-file$/);
  });

  it("uses a redirect target as a browser link and does not follow it", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: "https://files.example/doc" },
        }),
      );
    vi.stubGlobal("fetch", request);
    expect(
      await getDifyDocument({ documentId: "doc" }, secrets, "kb-1"),
    ).toMatchObject({ sourceUrl: "https://files.example/doc" });
    expect(request.mock.calls[1]?.[1]?.redirect).toBe("manual");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    401, 403, 500,
  ])("preserves preview on %s and skips the legacy route", async (status) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: [{ id: "one", content: "text" }] }),
      )
      .mockResolvedValueOnce(new Response(null, { status }));
    vi.stubGlobal("fetch", request);
    const res = await getDifyDocument({ documentId: "doc" }, secrets, "kb-1");
    expect(res).toMatchObject({
      kind: "chunks",
      chunks: [{ content: "text" }],
    });
    expect(res).not.toHaveProperty("sourceUrl");
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("reads a full batch with four concurrent requests and keeps the input order", async () => {
    let active = 0;
    let peak = 0;
    const request = vi.fn(async (url: string) => {
      active++;
      peak = Math.max(peak, active);
      const id = url.split("/").at(-1);
      await new Promise((resolve) =>
        setTimeout(resolve, id === "first" ? 5 : 0),
      );
      active--;
      return Response.json({ data: { id, content: id } });
    });
    vi.stubGlobal("fetch", request);
    const items = Array.from({ length: 100 }, (_, i) => ({
      documentId: "doc",
      chunkId: i === 0 ? "first" : String(i),
    }));
    const result = await getDifyChunks({ items }, secrets, "kb");
    expect(peak).toBe(4);
    expect(request).toHaveBeenCalledTimes(100);
    expect(result.items).toEqual(
      items.map((item) => ({ ...item, status: "ok", content: item.chunkId })),
    );
  });
});
