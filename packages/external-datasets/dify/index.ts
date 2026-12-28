import {
  defineExternalDataset,
  defineExternalDatasetManifest,
} from "@fastgpt-plugin/sdk-factory";
import {
  downloadDifyDocument,
  getDifyChunk,
  getDifyDocument,
  inputSchema,
  listDifyDatasets,
  searchDifyDataset,
  secretSchema,
  validateDify,
} from "./src/client";

export default defineExternalDataset({
  manifest: defineExternalDatasetManifest({
    pluginId: "dify-dataset",
    version: "1.0.0",
    name: {
      en: "Dify Knowledge Base",
      "zh-CN": "Dify 知识库",
    },
    description: {
      en: "Read-only external knowledge base adapter for Dify datasets.",
      "zh-CN":
        "对接 Dify 知识库的只读第三方知识库适配器，支持列表拉取、连接校验与语义/混合检索。",
    },
    meta: {
      provider: "dify",
      docUrl:
        "https://docs.dify.ai/guides/knowledge-base/maintain-dataset-via-api",
    },
  }),
  secretSchema,
  inputSchema,
  provider: {
    search: (input, ctx) =>
      searchDifyDataset(input, ctx.secrets, ctx.remoteDatasetId),
    validate: (ctx) => validateDify(ctx.secrets),
    listDatasets: (input, ctx) => listDifyDatasets(input, ctx.secrets),
    getDocument: (input, ctx) =>
      getDifyDocument(input, ctx.secrets, ctx.remoteDatasetId),
    getChunk: (input, ctx) =>
      getDifyChunk(input, ctx.secrets, ctx.remoteDatasetId),
    downloadDocument: (input, ctx) =>
      downloadDifyDocument(input, ctx.secrets, ctx.remoteDatasetId),
  },
});
