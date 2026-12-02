import { expect, test, vi } from "vitest";
import tool from "..";
import { InputType, OutputType, tool as toolCb } from "../src";

test("exports plugin metadata, dataset:read permission, and handler", () => {
  const manifest = tool.getUserToolManifest();
  expect(manifest.pluginId).toBe("datasetSearchTest");
  expect(manifest.permission).toEqual(["dataset:read"]);
  expect(tool.getToolHandler()).toBeDefined();
});

test("invokes ctx.invoke.dataset.search and returns normalized output", async () => {
  const search = vi.fn().mockResolvedValue([
    {
      list: [
        {
          id: "chunk-1",
          datasetId: "ds-1",
          collectionId: "col-1",
          sourceName: "doc.md",
          q: "FastGPT plugin reverse dataset search",
          a: "Supported via ctx.invoke.dataset.search",
          updateTime: "2026-12-02T00:00:00.000Z",
          chunkIndex: 0,
          score: [{ type: "embedding", value: 0.91, index: 0 }],
        },
      ],
      meta: {
        durationMs: 42,
        searchMode: "embedding",
        similarity: 0.3,
        usingSimilarityFilter: true,
        usingReRank: true,
        queryExtensionModelId: "model-ext-1",
      },
    },
    undefined,
  ]);

  const input = await InputType.parseAsync({
    datasets: ["ds-1"],
    query: "plugin dataset search",
    topk: 5,
    similarity: 0.3,
    usingReRank: true,
    usingQueryExtension: true,
    queryExtensionModel: "model-ext-1",
  });

  const output = await toolCb(input, {
    invoke: {
      dataset: { search },
    } as any,
  });

  expect(search).toHaveBeenCalledWith({
    scope: { datasetIds: ["ds-1"] },
    query: { text: "plugin dataset search" },
    rerank: { enabled: true },
    queryExtension: { enabled: true, modelId: "model-ext-1" },
    result: { topk: 5, similarity: 0.3 },
  });

  expect(OutputType.parse(output)).toEqual({
    receivedDatasetIds: ["ds-1"],
    total: 1,
    list: [
      {
        id: "chunk-1",
        datasetId: "ds-1",
        collectionId: "col-1",
        sourceName: "doc.md",
        q: "FastGPT plugin reverse dataset search",
        a: "Supported via ctx.invoke.dataset.search",
        score: [{ type: "embedding", value: 0.91, index: 0 }],
      },
    ],
    meta: {
      durationMs: 42,
      searchMode: "embedding",
      similarity: 0.3,
      usingSimilarityFilter: true,
      usingReRank: true,
      queryExtensionModelId: "model-ext-1",
    },
  });
});

test("throws localized error when dataset search fails", async () => {
  const search = vi
    .fn()
    .mockResolvedValue([
      undefined,
      { reason: { "zh-CN": "无知识库访问权限", en: "Permission denied" } },
    ]);

  const input = await InputType.parseAsync({
    datasets: ["ds-1"],
    query: "test",
  });

  await expect(
    toolCb(input, {
      invoke: {
        dataset: { search },
      } as any,
    }),
  ).rejects.toThrow("无知识库访问权限");
});
