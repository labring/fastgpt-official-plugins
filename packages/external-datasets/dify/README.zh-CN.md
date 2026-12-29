# Dify 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

对接 Dify 知识库（Knowledge Base）的只读外部知识库插件（`externalDataset` 类型），支持在线拉取知识库列表、连通性校验、实时检索、按需读取命中分块、分页浏览文档原文与代理下载原始文件。

## 适用版本与协议兼容性

| 插件版本 | 能力范围 | 适配的 Dify 版本 | 协议说明 |
| --- | --- | --- | --- |
| `1.0.0` | 校验、列表、检索、分块读取、原文预览 | Dify `v0.10+` / `v1.x`（云端 `https://api.dify.ai/v1` 及自托管实例） | 依赖 Dify Knowledge Base Service API `/v1/datasets/*` |
| `1.0.0` | 原始文件下载（`downloadDocument`） | **已实测通过 Dify `1.13.3+`**（Dify `1.9.2` 等较早版本不可用） | 优先调用新版 `/download`，遇 `404`/`405` 自动回退旧版 `/upload-file`；两者均返回 `404`/`405` 时提示当前文档无上传原件或 Dify 版本不支持文件下载接口 |

> 若后续 Dify 升级破坏上述 API 契约，本插件将发布新的主/次版本适配；请根据您实际部署的 Dify 版本，在插件市场右上角版本选择器中选用对应的插件版本。

## 支持能力与鉴权要求

需要提供 **Dify 知识库 API Key**（通常以 `dataset-` 开头，在 Dify 控制台「知识库 → API」页面生成），请求头统一使用 `Authorization: Bearer <apiKey>`。

| 能力事件 | 支持状态 | 调用的 Dify 接口 | 说明 |
| --- | :---: | --- | --- |
| `validate` | 支持 | `GET /datasets?page=1&limit=1` | 校验地址可达性与 API Key 有效性 |
| `listDatasets` | 支持 | `GET /datasets?page=&limit=&keyword=` | 分页拉取当前 API Key 可访问的远端知识库 |
| `search` | 支持 | `POST /datasets/{datasetId}/retrieve` | 仅透传 `query`，沿用 Dify 知识库自身配置的检索模式与重排策略；若为 Q&A 分段会自动拼接答案文本 |
| `getDocument` | 支持 | `GET /datasets/{datasetId}/documents/{documentId}/segments` | 分页拉取文档分段列表用于原文抽屉阅读 |
| `getChunk` | 支持 | `GET /datasets/{datasetId}/documents/{documentId}/segments/{chunkId}` | 按需实时透传读取单个命中分块正文 |
| `downloadDocument` | 支持 | `GET /datasets/{datasetId}/documents/{documentId}/download`（回退 `/upload-file`） | 服务端代理下载原始文件（上限 20 MiB）；仅在下载地址与 `baseUrl` 同源时附带 Bearer 凭证，防止密钥泄漏到外部对象存储 |

## 配置说明

| 字段 | 必填 | 加密存储 | 说明 |
| --- | :---: | :---: | --- |
| `baseUrl` | 是 | 否 | Dify 知识库 API 基础地址，默认 `https://api.dify.ai/v1`；自托管实例请填写实际可访问的 `/v1` 地址（例如 `http://your-dify-host/v1`） |
| `apiKey` | 是 | 是 | Dify 知识库专用 API Key（以 `dataset-` 开头），切勿使用应用（App）API Key |

## 注意事项

- **仅支持只读检索**：本插件不提供向 Dify 写入、修改或删除文档/分块的能力，数据维护请在 Dify 侧完成。
- **检索参数由 Dify 侧管理**：`search` 仅传递 `query`，Top-K、相似度阈值、混合检索与 Dify 内部重排参数完全沿用目标知识库在 Dify 中的配置；与 FastGPT 本地知识库或其他外部库混选时，FastGPT 会在合并后执行统一重排与 Token 预算控制。
- **无源文件的文档无法下载**：仅通过文件上传方式创建的文档支持原始文件下载；网页同步、Notion 同步或纯手工文本等未保存源文件的文档在点击下载时会返回不可用提示。

## 本地开发与构建

```bash
pnpm --filter fastgpt-external-dataset-dify test
pnpm --filter fastgpt-external-dataset-dify type-check
pnpm --filter fastgpt-external-dataset-dify build
pnpm --filter fastgpt-external-dataset-dify check
pnpm --filter fastgpt-external-dataset-dify pack
```

## 参考链接

- [Dify 知识库 API 官方文档](https://docs.dify.ai/guides/knowledge-base/maintain-dataset-via-api)
