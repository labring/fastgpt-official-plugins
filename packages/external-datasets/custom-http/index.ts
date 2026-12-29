import {
  defineExternalDataset,
  defineExternalDatasetManifest,
} from "@fastgpt-plugin/sdk-factory";
import {
  getCustomHttpChunks,
  getCustomHttpDocument,
  inputSchema,
  listCustomHttpDatasets,
  searchCustomHttp,
  secretSchema,
  validateCustomHttp,
} from "./src/client";

export default defineExternalDataset({
  manifest: defineExternalDatasetManifest({
    pluginId: "custom-http-dataset",
    version: "1.0.0",
    name: {
      en: "Custom HTTP Knowledge Base",
      "zh-CN": "自定义 HTTP 知识库",
    },
    description: {
      en: "Generic read-only external knowledge base adapter following FastGPT's standard REST contract (listing, search, batch chunk retrieval, and document preview).",
      "zh-CN":
        "通用只读外部知识库适配器，遵循 FastGPT 标准 REST 契约，支持列表拉取、连接校验、检索、批量分块读取与原文预览。",
    },
    meta: {
      provider: "custom-http",
    },
  }),
  secretSchema,
  inputSchema,
  provider: {
    search: (input, ctx) =>
      searchCustomHttp(input, ctx.secrets, ctx.remoteDatasetId),
    validate: (ctx) => validateCustomHttp(ctx.secrets),
    listDatasets: (input, ctx) => listCustomHttpDatasets(input, ctx.secrets),
    getDocument: (input, ctx) =>
      getCustomHttpDocument(input, ctx.secrets, ctx.remoteDatasetId),
    getChunks: (input, ctx) =>
      getCustomHttpChunks(input, ctx.secrets, ctx.remoteDatasetId),
  },
});
