# RAGFlow 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

对接 RAGFlow 知识库的只读外部知识库插件（`externalDataset` 类型），支持知识库列表拉取、连通性校验、实时检索、按需分块读取、文档原文分页浏览与原始文件代理下载。

## 适用版本与协议兼容性

| 插件版本 | 适配的 RAGFlow 版本 | 协议说明 |
| --- | --- | --- |
| `1.0.0` | RAGFlow `v0.13+` ～ `v0.20+`（HTTP API `/api/v1`） | 兼容新版单分块直查接口 `/chunks/{chunkId}`；当 RAGFlow（如 `0.20.5`）返回 HTTP `404`/`405` 或 HTTP `200` + 业务码 `100`（`MethodNotAllowed 405` / `NotFound`）时自动回退为 `/chunks?id={chunkId}` 过滤查询并严格校验分块 ID 匹配 |

> 若后续 RAGFlow 升级调整 `/api/v1` 协议，本插件将发布新版本适配；请按您实际部署的 RAGFlow 版本在插件市场中选择对应插件版本。

## 支持能力与鉴权要求

需要提供 **RAGFlow API Key**（在 RAGFlow 控制台「右上角头像 → API」生成），请求头统一使用 `Authorization: Bearer <apiKey>`。插件同时校验 HTTP 状态码与 RAGFlow 业务返回体中的 `code === 0`。

| 能力事件 | 支持状态 | 调用的 RAGFlow 接口 | 说明 |
| --- | :---: | --- | --- |
| `validate` | 支持 | `GET /api/v1/datasets?page=1&page_size=1` | 校验服务可达性、鉴权及 `code === 0` |
| `listDatasets` | 支持 | `GET /api/v1/datasets?page=&page_size=&name=` | 分页拉取远端知识库列表并支持按名称关键词过滤 |
| `search` | 支持 | `POST /api/v1/retrieval` | 传递 `question` 与目标 `dataset_ids`，沿用 RAGFlow 侧默认召回参数 |
| `getDocument` | 支持 | `GET /api/v1/datasets/{datasetId}/documents/{documentId}/chunks` | 分页拉取文档全部分块用于原文抽屉阅读 |
| `getChunk` | 支持 | `GET /api/v1/datasets/{datasetId}/documents/{documentId}/chunks/{chunkId}`（回退 `?id=`） | 按需实时透传读取单条命中分块正文 |
| `downloadDocument` | 支持 | `GET /api/v1/datasets/{datasetId}/documents/{documentId}` | 服务端代理下载原始上传文件（上限 20 MiB），自动识别 RAGFlow HTTP 200 JSON 业务错误包 |

## 配置说明

| 字段 | 必填 | 加密存储 | 说明 |
| --- | :---: | :---: | --- |
| `baseUrl` | 是 | 否 | RAGFlow 服务基础地址，例如 `http://ragflow.example.com`（填写时带或不带 `/api/v1` 后缀均可，插件会自动归一化） |
| `apiKey` | 是 | 是 | RAGFlow 平台生成的 Bearer API Key |

## 注意事项

- **仅支持只读检索**：文档上传、解析配置与分块编辑请在 RAGFlow 侧操作。
- **业务错误拦截**：RAGFlow 的部分鉴权或资源缺失错误会返回 HTTP `200` + 非零 `code`，插件在 JSON 与下载接口中均会拦截并抛出上游 `message`。
- **大文件限制**：单次原始文件代理下载上限为 `20 MiB`，超过限制的文件会在服务端流式读取前或读取中立即中止。

## 本地开发与构建

```bash
pnpm --filter fastgpt-external-dataset-ragflow test
pnpm --filter fastgpt-external-dataset-ragflow type-check
pnpm --filter fastgpt-external-dataset-ragflow build
pnpm --filter fastgpt-external-dataset-ragflow check
pnpm --filter fastgpt-external-dataset-ragflow pack
```

## 参考链接

- [RAGFlow HTTP API 参考文档](https://ragflow.io/docs/dev/http_api_reference)
