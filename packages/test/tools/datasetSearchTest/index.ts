import {
  createToolHandler,
  Datasets,
  defineInputSchema,
  defineOutputSchema,
  defineTool,
  Model,
} from "@fastgpt-plugin/sdk-factory";
import z from "zod";
import {
  InputType,
  OutputType,
  SearchMetaSchema,
  SearchResultItemSchema,
  tool as toolCb,
} from "./src";

const secretSchema = z.object({});

const inputSchema = defineInputSchema({
  datasets: {
    type: Datasets,
    title: { en: "Datasets", "zh-CN": "知识库" },
    description: {
      en: "Select datasets to search.",
      "zh-CN": "选择要检索的知识库。",
    },
  },
  query: {
    type: z.string().min(1),
    title: { en: "Query", "zh-CN": "检索内容" },
    description: {
      en: "Text query to search in the selected datasets.",
      "zh-CN": "在所选知识库中检索的文本问题。",
    },
    isToolParam: true,
  },
  topk: {
    type: z.number().int().min(1).max(100).optional(),
    title: { en: "Top K", "zh-CN": "返回条数 (Top K)" },
    description: {
      en: "Maximum number of chunks to return (1-100).",
      "zh-CN": "最多返回的分块数量（1-100）。",
    },
    isToolParam: true,
  },
  similarity: {
    type: z.number().min(0).max(1).optional(),
    title: { en: "Similarity", "zh-CN": "最低相关度" },
    description: {
      en: "Minimum similarity threshold between 0 and 1.",
      "zh-CN": "最低相关度阈值（0-1）。",
    },
  },
  usingReRank: {
    type: z.boolean().optional(),
    title: { en: "Enable ReRank", "zh-CN": "开启重排" },
    description: {
      en: "Enable default rerank model during dataset search.",
      "zh-CN": "检索时启用默认重排模型。",
    },
  },
  usingQueryExtension: {
    type: z.boolean().optional(),
    title: { en: "Enable Query Extension", "zh-CN": "开启问题优化" },
    description: {
      en: "Enable LLM query extension before dataset search.",
      "zh-CN": "检索前启用模型问题优化。",
    },
  },
  queryExtensionModel: {
    type: Model.optional(),
    title: { en: "Query Extension Model", "zh-CN": "问题优化模型" },
    description: {
      en: "Optional LLM model used for query extension.",
      "zh-CN": "可选，指定问题优化使用的模型。",
    },
  },
});

const outputSchema = defineOutputSchema({
  receivedDatasetIds: {
    type: z.array(z.string()),
    title: { en: "Received Dataset IDs", "zh-CN": "收到的知识库 ID" },
    description: {
      en: "Dataset IDs received by the plugin handler.",
      "zh-CN": "插件实际收到的知识库 ID 列表。",
    },
  },
  total: {
    type: z.number(),
    title: { en: "Total Hits", "zh-CN": "命中条数" },
    description: {
      en: "Number of matched chunks returned.",
      "zh-CN": "返回的命中分块数量。",
    },
  },
  list: {
    type: z.array(SearchResultItemSchema),
    title: { en: "Search Results", "zh-CN": "检索结果" },
    description: {
      en: "Matched dataset chunks.",
      "zh-CN": "命中的知识库分块列表。",
    },
  },
  meta: {
    type: SearchMetaSchema,
    title: { en: "Search Meta", "zh-CN": "检索元信息" },
    description: {
      en: "Execution metadata returned by dataset search.",
      "zh-CN": "知识库检索返回的执行元信息。",
    },
  },
});

const handler = createToolHandler({
  inputSchema,
  outputSchema,
  secretSchema,
  handler: async (input, ctx) => {
    const parsedInput = await InputType.parseAsync(input);
    const output = await toolCb(parsedInput, ctx);
    return OutputType.parseAsync(output);
  },
});

const tool = defineTool({
  manifest: {
    pluginId: "datasetSearchTest",
    name: {
      en: "Dataset Search Test",
      "zh-CN": "知识库检索测试",
    },
    description: {
      en: "Test plugin for reverse dataset.search invocation and dataset selector binding.",
      "zh-CN": "用于测试插件通过知识库选择器绑定并反向调用知识库检索。",
    },
    version: "0.1.0",
    versionDescription: {
      en: "Initial version",
      "zh-CN": "初始版本",
    },
    tags: ["tools"],
    permission: ["dataset:read"],
  },
  handler,
});

export default tool;
