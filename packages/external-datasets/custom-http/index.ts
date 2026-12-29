import {
  defineExternalDataset,
  defineExternalDatasetManifest,
} from "@fastgpt-plugin/sdk-factory";
import {
  downloadCustomHttpDocument,
  getCustomHttpChunk,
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
      en: "Generic read-only external knowledge base adapter following FastGPT's standard REST contract (list, search, chunk, document, and file download).",
      "zh-CN":
        "通用只读外部知识库适配器，遵循 FastGPT 标准 REST 契约，支持列表拉取、连接校验、检索、分块/原文读取与原始文件下载。",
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
    getChunk: (input, ctx) =>
      getCustomHttpChunk(input, ctx.secrets, ctx.remoteDatasetId),
    downloadDocument: (input, ctx) =>
      downloadCustomHttpDocument(input, ctx.secrets, ctx.remoteDatasetId),
  },
});
