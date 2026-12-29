import {
  defineExternalDataset,
  defineExternalDatasetManifest,
} from "@fastgpt-plugin/sdk-factory";
import {
  downloadMaxKBDocument,
  getMaxKBChunk,
  getMaxKBDocument,
  inputSchema,
  listMaxKBDatasets,
  searchMaxKBDataset,
  secretSchema,
  validateMaxKB,
} from "./src/client";

export default defineExternalDataset({
  manifest: defineExternalDatasetManifest({
    pluginId: "maxkb-dataset",
    version: "1.0.0",
    name: {
      en: "MaxKB Knowledge Base",
      "zh-CN": "MaxKB 知识库",
    },
    description: {
      en: "Read-only external knowledge base adapter for MaxKB (supports v2 and v1 APIs).",
      "zh-CN":
        "对接 MaxKB 知识库的只读第三方知识库适配器，支持 v2/v1 接口、列表拉取与命中测试检索。",
    },
    meta: {
      provider: "maxkb",
      docUrl: "https://maxkb.cn/docs/",
    },
  }),
  secretSchema,
  inputSchema,
  provider: {
    search: (input, ctx) =>
      searchMaxKBDataset(input, ctx.secrets, ctx.remoteDatasetId),
    validate: (ctx) => validateMaxKB(ctx.secrets),
    listDatasets: (input, ctx) => listMaxKBDatasets(input, ctx.secrets),
    getDocument: (input, ctx) =>
      getMaxKBDocument(input, ctx.secrets, ctx.remoteDatasetId),
    getChunk: (input, ctx) =>
      getMaxKBChunk(input, ctx.secrets, ctx.remoteDatasetId),
    downloadDocument: (input, ctx) =>
      downloadMaxKBDocument(input, ctx.secrets, ctx.remoteDatasetId),
  },
});
