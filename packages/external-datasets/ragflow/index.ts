import {
  defineExternalDataset,
  defineExternalDatasetManifest,
} from "@fastgpt-plugin/sdk-factory";
import {
  downloadRagFlowDocument,
  getRagFlowChunk,
  getRagFlowDocument,
  inputSchema,
  listRagFlowDatasets,
  searchRagFlowDataset,
  secretSchema,
  validateRagFlow,
} from "./src/client";

export default defineExternalDataset({
  manifest: defineExternalDatasetManifest({
    pluginId: "ragflow-dataset",
    version: "1.0.0",
    name: {
      en: "RAGFlow Knowledge Base",
      "zh-CN": "RAGFlow 知识库",
    },
    description: {
      en: "Read-only external knowledge base adapter for RAGFlow.",
      "zh-CN":
        "对接 RAGFlow 知识库的只读第三方知识库适配器，支持列表拉取、连接校验与混合检索。",
    },
    meta: {
      provider: "ragflow",
      docUrl: "https://ragflow.io/docs/dev/http_api_reference",
    },
  }),
  secretSchema,
  inputSchema,
  provider: {
    search: (input, ctx) =>
      searchRagFlowDataset(input, ctx.secrets, ctx.remoteDatasetId),
    validate: (ctx) => validateRagFlow(ctx.secrets),
    listDatasets: (input, ctx) => listRagFlowDatasets(input, ctx.secrets),
    getDocument: (input, ctx) =>
      getRagFlowDocument(input, ctx.secrets, ctx.remoteDatasetId),
    getChunk: (input, ctx) =>
      getRagFlowChunk(input, ctx.secrets, ctx.remoteDatasetId),
    downloadDocument: (input, ctx) =>
      downloadRagFlowDocument(input, ctx.secrets, ctx.remoteDatasetId),
  },
});
