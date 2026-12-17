import { afterEach, describe, expect, it, vi } from "vitest";
import {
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
      content:
        "FastGPT supports external datasets.\n\nRead-only real-time retrieval.",
      sourceName: "guide.md",
      score: 0.88,
      chunkIndex: 1,
    });
    expect(res.chunks[1]?.score).toBeUndefined();
  });
});
