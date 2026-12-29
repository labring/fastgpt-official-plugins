# MaxKB 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

对接 MaxKB 知识库的只读外部知识库插件（`externalDataset` 类型），支持 MaxKB `v1`、`v2` 与 `v3` 接口适配，覆盖连接校验、知识库列表拉取、命中检索，并在使用 v2/v3 管理员 Token 时提供完整的单分块读取、文档原文浏览与原始文件下载能力。

## 适用版本与协议兼容性

MaxKB 不同大版本及凭证类型的开放接口差异较大，请先对照下表选择 `apiVersion` 与 `apiKey`：

| 插件版本 | MaxKB 版本 | 凭证类型 | `validate` | `listDatasets` | `search` | `getChunk` | `getDocument` | `downloadDocument` |
| --- | --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `1.0.0` | **MaxKB v2 / v3**（`apiVersion=v2`） | **管理员登录 Token**（推荐，全能力） | 支持 | 支持 | 支持 | 支持 | 支持 | 支持（仅手动上传文件） |
| `1.0.0` | **MaxKB v3**（`apiVersion=v2`） | **对话用户 API Key**（`chat-` 开头） | 支持 | 支持 | 支持 | 不支持* | 不支持* | 不支持* |
| `1.0.0` | **MaxKB v1**（`apiVersion=v1`） | **管理员 Token / API Key** | 支持 | 支持 | 支持 | 支持 | 支持 | 不支持（v1 无源文件下载接口） |

> \* **为什么 `chat-` API Key 不支持分块/原文/下载**：MaxKB v3 对话用户外部检索接口仅开放 `/chat/api/v3/knowledge_mcp`（列表）与 `/chat/api/v3/knowledge/{id}/retrieve`（检索），未开放管理端段落查询与源文件下载接口。使用 `chat-` Key 时，本插件在 `search` 结果中不暴露 `documentId`，FastGPT 会自动将其切换为仅检索模式，不会产生无效报错；如需在对话引用中查看分块正文、原文与下载原文件，请改用管理员 Token。

## 调用的 MaxKB 上游接口

| 模式 | 接口路径 |
| --- | --- |
| **v2 / v3 管理员 Token** | 列表：`GET /admin/api/workspace/{workspaceId}/knowledge/{page}/{pageSize}?folder_id={workspaceId}`<br/>检索：`POST /admin/api/workspace/{workspaceId}/knowledge/{id}/hit_test`（v2.10+ / v3.0+；遇 v2 早期版本如 `2.4.1` 返回方法不允许时自动回退 `PUT`）<br/>原文：`GET /admin/api/workspace/{workspaceId}/knowledge/{id}/document/{docId}/paragraph/{page}/{pageSize}`<br/>单块：`GET /admin/api/workspace/{workspaceId}/knowledge/{id}/document/{docId}/paragraph/{chunkId}`<br/>下载：`GET /admin/api/workspace/{workspaceId}/knowledge/{id}/document/{docId}/download_source_file` |
| **v3 `chat-` API Key** | 列表：`POST /chat/api/v3/knowledge_mcp`（JSON-RPC `list_knowledge`，兼容 JSON 与 SSE 响应）<br/>检索：`POST /chat/api/v3/knowledge/{id}/retrieve` |
| **v1 管理员模式** | 列表：`GET /api/dataset/{page}/{pageSize}`<br/>检索：`PUT /api/dataset/{id}/hit_test`<br/>原文：`GET /api/dataset/{id}/document/{docId}/paragraph/{page}/{pageSize}`<br/>单块：`GET /api/dataset/{id}/document/{docId}/paragraph/{chunkId}` |

## 配置说明

| 字段 | 必填 | 加密存储 | 说明 |
| --- | :---: | :---: | --- |
| `baseUrl` | 是 | 否 | MaxKB 服务基础地址，例如 `http://127.0.0.1:8080` |
| `apiKey` | 是 | 是 | MaxKB 管理员登录 Token（推荐，可开启分块/原文/下载全能力），或 MaxKB v3 对话用户 API Key（`chat-` 开头，仅支持检索） |
| `apiVersion` | 是 | 否 | 接口版本：MaxKB v2 / v3 选 `v2`（默认，自动区分 `chat-` Key 与管理员 Token）；老版本 MaxKB v1 选 `v1` |
| `workspaceId` | 否 | 否 | MaxKB v2 / v3 工作空间 ID，默认 `default`（仅管理员 Token 模式生效） |

## 注意事项

- **仅手动上传的文档可下载原文件**：MaxKB 的 `download_source_file` 仅对本地文件上传创建的文档有效；Web 站点同步或手工创建的文档在 MaxKB 侧无源文件，下载时会返回「File not exist」提示。
- **中文文件名与大小限制**：插件自动解码 MaxKB `Content-Disposition` 中的 URL 编码文件名，并强制限制单文件下载不超过 `20 MiB`。
- **Token 有效期**：若使用管理员登录 Token，请注意 MaxKB 侧 Token 过期后的刷新维护。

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
