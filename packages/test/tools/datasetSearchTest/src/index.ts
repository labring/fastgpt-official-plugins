import type {
  InvokeDatasetSearchInputType,
  ToolHandlerContext,
} from "@fastgpt-plugin/sdk-factory";
import z from "zod";

export const InputType = z.object({
  datasets: z.array(z.string()).min(1),
  query: z.string().trim().min(1),
  topk: z.number().int().min(1).max(100).optional(),
  similarity: z.number().min(0).max(1).optional(),
  usingReRank: z.boolean().optional(),
  usingQueryExtension: z.boolean().optional(),
  queryExtensionModel: z.string().min(1).optional(),
});

export const SearchResultItemSchema = z.object({
  id: z.string(),
  datasetId: z.string(),
  collectionId: z.string(),
  sourceName: z.string(),
  q: z.string(),
  a: z.string().optional(),
  score: z.array(
    z.object({
      type: z.string(),
      value: z.number(),
      index: z.number(),
    }),
  ),
});

export const SearchMetaSchema = z.object({
  durationMs: z.number(),
  searchMode: z.string(),
  maxTokens: z.number().optional(),
  similarity: z.number(),
  usingSimilarityFilter: z.boolean(),
  usingReRank: z.boolean(),
  queryExtensionModelId: z.string().optional(),
});

export const OutputType = z.object({
  receivedDatasetIds: z.array(z.string()),
  total: z.number(),
  list: z.array(SearchResultItemSchema),
  meta: SearchMetaSchema,
});

function formatInvokeError(err: unknown): string {
  if (err && typeof err === "object") {
    const record = err as {
      reason?: string | { "zh-CN"?: string; en?: string };
      message?: string;
    };
    if (typeof record.reason === "string" && record.reason) {
      return record.reason;
    }
    if (record.reason && typeof record.reason === "object") {
      const localized = record.reason["zh-CN"] ?? record.reason.en;
      if (localized) {
        return localized;
      }
    }
    if (typeof record.message === "string" && record.message) {
      return record.message;
    }
  }
  return "Dataset search failed";
}

export async function tool(
  input: z.infer<typeof InputType>,
  ctx: Pick<ToolHandlerContext, "invoke">,
): Promise<z.infer<typeof OutputType>> {
  const params: InvokeDatasetSearchInputType = {
    scope: {
      datasetIds: input.datasets,
    },
    query: {
      text: input.query,
    },
    ...(input.usingReRank ? { rerank: { enabled: true } } : {}),
    ...(input.usingQueryExtension
      ? {
          queryExtension: {
            enabled: true,
            ...(input.queryExtensionModel
              ? { modelId: input.queryExtensionModel }
              : {}),
          },
        }
      : {}),
    ...(input.topk !== undefined || input.similarity !== undefined
      ? {
          result: {
            ...(input.topk !== undefined ? { topk: input.topk } : {}),
            ...(input.similarity !== undefined
              ? { similarity: input.similarity }
              : {}),
          },
        }
      : {}),
  };

  const [result, err] = await ctx.invoke.dataset.search(params);
  if (err || !result) {
    throw new Error(formatInvokeError(err));
  }

  return {
    receivedDatasetIds: input.datasets,
    total: result.list.length,
    list: result.list.map((item) => ({
      id: item.id,
      datasetId: item.datasetId,
      collectionId: item.collectionId,
      sourceName: item.sourceName,
      q: item.q,
      ...(item.a !== undefined ? { a: item.a } : {}),
      score: item.score,
    })),
    meta: {
      durationMs: result.meta.durationMs,
      searchMode: result.meta.searchMode,
      ...(result.meta.maxTokens !== undefined
        ? { maxTokens: result.meta.maxTokens }
        : {}),
      similarity: result.meta.similarity,
      usingSimilarityFilter: result.meta.usingSimilarityFilter,
      usingReRank: result.meta.usingReRank,
      ...(result.meta.queryExtensionModelId !== undefined
        ? { queryExtensionModelId: result.meta.queryExtensionModelId }
        : {}),
    },
  };
}
