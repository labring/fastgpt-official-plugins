import {
  defineExternalDataset,
  defineExternalDatasetManifest,
} from "@fastgpt-plugin/sdk-factory";
import {
  inputSchema,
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
      en: "Generic read-only external knowledge base adapter for any standard REST retrieval service.",
      "zh-CN":
        "通用只读外部知识库适配器，支持对接任意遵循标准 REST 契约的自研或第三方检索服务。",
    },
    meta: {
      provider: "custom-http",
    },
  }),
  secretSchema,
  inputSchema,
  provider: {
    search: (input, ctx) => searchCustomHttp(input, ctx.secrets),
    validate: (ctx) => validateCustomHttp(ctx.secrets),
  },
});
