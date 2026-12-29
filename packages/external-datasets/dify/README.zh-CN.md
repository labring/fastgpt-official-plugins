# Dify 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

插件通过 Dify 知识库 API 实时读取数据。请填写以 `/v1` 结尾的 `baseUrl` 和知识库专用的 `dataset-` 密钥。已在 Dify 1.13.3 验证。

| 事件 | Dify 请求与行为 |
| --- | --- |
| `validate`、`listDatasets` | `GET /datasets` 校验连接并分页列出知识库。 |
| `search` | `POST /datasets/{id}/retrieve` 只发送 `query`，沿用 Dify 的检索、阈值和重排配置。问答分段会同时返回问题和答案。 |
| `getChunks` | 对每项请求 `GET /datasets/{id}/documents/{documentId}/segments/{chunkId}`。 |
| `getDocument` | 分页读取文档的 `segments`。首页还会查询原文链接。 |

首次预览时，插件请求文档下的 `/download` 获取链接。仅当接口返回 HTTP 404 或 405 时再试 `/upload-file`。插件只读取 JSON 链接或重定向地址，不跟随跳转。若接口返回二进制、报错或没有链接，仍展示文档分段。

请将 Dify 的文件访问地址配置为用户浏览器可访问的地址。原文链接可以是短期签名链接，过期后可重新打开预览获取新链接。

## 批量回源和原文访问

只读插件版本为 `1.0.0`，使用 `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` 和 `@fastgpt-plugin/cli@0.2.3-alpha.4` 构建。运行时需支持 `getChunks`。

悬浮引用请求 1 条分块，引用列表每批请求 1～100 条。适配器最多同时读取 4 条，逐条返回状态。用户有权限且存在有效 HTTP(S) 链接时，浏览器可直接打开原文，FastGPT 不传输文件。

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
