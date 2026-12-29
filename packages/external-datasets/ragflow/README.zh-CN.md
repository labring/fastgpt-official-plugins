# RAGFlow 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

填写 RAGFlow 服务地址 `baseUrl` 和 API 密钥 `apiKey`。插件自动补齐 `/api/v1` 前缀。已在 RAGFlow 0.20.5 验证。

| 事件 | RAGFlow 请求与行为 |
| --- | --- |
| `validate`、`listDatasets` | `GET /datasets` 校验连接并分页列出可访问的知识库。 |
| `search` | `POST /retrieval` 发送 `question`、单库 `dataset_ids` 和 `page: 1`。其他参数沿用上游默认值。 |
| `getChunks` | 优先调用文档下的 `GET /chunks/{chunkId}`。旧版缺少该路由时按 ID 查列表。 |
| `getDocument` | 分页读取 `GET /datasets/{id}/documents/{documentId}/chunks`。 |

单块接口返回 HTTP 404/405 或明确的路由错误时，插件才会改查 `/chunks?id={chunkId}&page=1&page_size=1`。鉴权失败、`ModelNotFound`、超时等业务或服务故障不触发列表查询。插件只返回目标文档内匹配的分块。

RAGFlow 的文件接口需要服务端凭据。插件提供分块与整篇预览，不向浏览器提供该接口作为原文链接。

## 批量回源和原文访问

只读插件版本为 `1.0.0`，使用 `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` 和 `@fastgpt-plugin/cli@0.2.3-alpha.4` 构建。运行时需支持 `getChunks`。

悬浮引用请求 1 条分块，引用列表每批请求 1～100 条。适配器最多同时读取 4 条，逐条返回状态。用户有权限且存在有效 HTTP(S) 链接时，浏览器可直接打开原文，FastGPT 不传输文件。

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
