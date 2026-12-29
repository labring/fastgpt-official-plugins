# MaxKB 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

填写服务根地址 `baseUrl` 和不带 `Bearer` 前缀的 `apiKey`。选择 `apiVersion` 时请同时核对 MaxKB 版本和凭据类型。

| 服务与凭据 | 配置 | 检索路径 | 引用能力 |
| --- | --- | --- | --- |
| v1 管理员登录令牌 | `v1` | `PUT /api/dataset/{id}/hit_test`，请求头直接携带原始令牌 | 分块和文档预览 |
| v2/v3 管理员令牌 | `v2`，`workspaceId` 默认 `default` | `POST /admin/api/workspace/{workspaceId}/knowledge/{id}/hit_test`，使用 Bearer | 分块和文档预览 |
| v3 对话用户 `chat-` 密钥 | `v2` | `POST /chat/api/v3/knowledge/{id}/retrieve` | 仅检索 |

`validate`、`listDatasets` 分别校验连接、列出知识库。`chat-` 密钥通过 `knowledge_mcp` 获取列表，支持 JSON 和 SSE。`search` 使用 `query_text`、`top_number: 10`、`similarity: 0` 和 `search_mode: "embedding"`。

v2/v3 管理接口仅在明确拒绝 POST 方法时改用 PUT。业务错误文字包含数字 `405` 不会触发重试。已在 v1.10.15 和 v2.4.1 验证管理接口。

管理员可通过 `getChunks` 读取 `paragraph/{chunkId}`，通过 `getDocument` 读取 `paragraph/{page}/{pageSize}`。对话密钥会关闭这两项能力。各模式均不提供浏览器可直开的原文件链接。

## 批量回源和原文访问

只读插件版本为 `1.0.0`，使用 `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` 和 `@fastgpt-plugin/cli@0.2.3-alpha.4` 构建。运行时需支持 `getChunks`。

悬浮引用请求 1 条分块，引用列表每批请求 1～100 条。适配器最多同时读取 4 条，逐条返回状态。用户有权限且存在有效 HTTP(S) 链接时，浏览器可直接打开原文，FastGPT 不传输文件。

## 本地开发与构建

```bash
pnpm --filter fastgpt-external-dataset-maxkb test
pnpm --filter fastgpt-external-dataset-maxkb type-check
pnpm --filter fastgpt-external-dataset-maxkb build
pnpm --filter fastgpt-external-dataset-maxkb check
pnpm --filter fastgpt-external-dataset-maxkb pack
```

## 参考链接

- [MaxKB 官方文档](https://maxkb.cn/docs/)
