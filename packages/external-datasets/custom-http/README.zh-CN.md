# 自定义 HTTP 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

通用只读外部知识库适配器（`externalDataset` 类型），用于将企业自研知识库、内部搜索引擎或第三方知识系统通过 **FastGPT 标准外部知识库 REST 契约** 无缝接入 FastGPT，与其他官方外部知识库插件共享同一套 6 协议体验。

## 适用版本与契约版本

| 插件版本 | 协议契约版本 | 说明 |
| --- | --- | --- |
| `1.0.0` | FastGPT External Dataset REST v1 | 基于统一 `baseUrl` 的标准 6 接口 REST 协议（列表、校验、检索、原文、分块、下载）；兼容 FastGPT v4.18+ 与 `@fastgpt-plugin/sdk-factory@1.3.0-alpha.4+` |

## 配置说明

| 字段 | 必填 | 加密存储 | 说明 |
| --- | :---: | :---: | --- |
| `baseUrl` | 是 | 否 | 实现下方标准 REST 契约的服务基础地址，例如 `https://kb.internal.example.com/api/v1`（插件会自动去除末尾 `/`） |
| `authHeaderName` | 否 | 否 | 鉴权请求头名称，默认 `Authorization` |
| `authHeaderValue` | 否 | 是 | 鉴权请求头值（加密保存），例如 `Bearer your-token` |
| `extraHeadersJson` | 否 | 否 | 可选附加 HTTP 请求头 JSON 对象，例如 `{"X-Tenant":"acme"}`（值需为字符串） |

## 标准 6 接口 REST 契约

自研服务只需在 `{baseUrl}` 下实现以下路由即可完整接入：

| 能力事件 | HTTP 方法与路径 | 是否必实现 | 说明 |
| --- | --- | :---: | --- |
| `validate` / `listDatasets` | `GET {baseUrl}/datasets?page=1&pageSize=20&keyword=` | **必实现** | 校验连接时插件请求 `page=1&pageSize=1`；拉取列表时分页传 `page` / `pageSize` / `keyword` |
| `search` | `POST {baseUrl}/datasets/{datasetId}/search` | **必实现** | 执行只读检索并返回标准 `chunks` 数组 |
| `getDocument` | `GET {baseUrl}/datasets/{datasetId}/documents/{documentId}?page=1&pageSize=20` | 按需实现* | 原文抽屉读取，支持 `chunks` / `text` / `url` 三种响应形态 |
| `getChunk` | `GET {baseUrl}/datasets/{datasetId}/documents/{documentId}/chunks/{chunkId}` | 按需实现* | 对话引用点击查看单条命中分块正文 |
| `downloadDocument` | `GET {baseUrl}/datasets/{datasetId}/documents/{documentId}/download` | 按需实现* | 代理下载原始文件二进制流（单文件上限 20 MiB） |

> \* **最小接入与优雅降级**：若自研服务暂不提供分块查询、原文浏览或文件下载，只需实现 `GET /datasets` 与 `POST /datasets/{datasetId}/search`，并在 `search` 返回的每条分块中**省略 `documentId`**。FastGPT 会自动将其识别为仅检索模式，隐藏或禁用对应按钮而不会报错；若返回了安全的 `http(s)://` `sourceUrl`，前端仍可展示来源外链。

### 1. 知识库列表与连通性校验（`GET /datasets`）

响应示例（HTTP `200`）：

```json
{
  "datasets": [
    {
      "id": "ds-prod-docs",
      "name": "产品帮助中心",
      "description": "面向客户的公开帮助文档"
    }
  ],
  "hasMore": false
}
```

### 2. 检索（`POST /datasets/{datasetId}/search`）

请求体（`Content-Type: application/json`，未开启的参数不会下发）：

```json
{
  "query": "如何配置外部知识库",
  "topK": 10,
  "maxTokens": 3000,
  "scoreThreshold": 0.5,
  "filter": { "env": "prod" },
  "imageUrls": []
}
```

响应示例（HTTP `200`）：

```json
{
  "requestId": "req-001",
  "chunks": [
    {
      "id": "chunk-101",
      "documentId": "doc-42",
      "content": "FastGPT 支持通过外部知识库插件实时检索远端数据。",
      "title": "外部知识库概览",
      "sourceName": "external-dataset-guide.md",
      "sourceUrl": "https://docs.example.com/external-dataset",
      "score": 0.86,
      "chunkIndex": 0,
      "metadata": { "category": "guide" }
    }
  ]
}
```

- `score` 仅在上游具备真实相关性分值时返回有限数字，切勿伪造分数；
- `sourceUrl` 仅接受 `http://` 或 `https://` 协议，其他协议会被自动剥离。

### 3. 文档原文读取（`GET /datasets/{datasetId}/documents/{documentId}`）

支持查询参数 `page`、`pageSize`、`chunkId`、`chunkIndex`。返回体支持三种 `kind`：

- **分页分块（`kind: "chunks"`）**：
  ```json
  {
    "kind": "chunks",
    "documentId": "doc-42",
    "title": "external-dataset-guide.md",
    "sourceUrl": "https://docs.example.com/external-dataset",
    "chunks": [{ "id": "chunk-101", "content": "...", "chunkIndex": 0 }],
    "total": 12,
    "page": 1,
    "pageSize": 20,
    "hasMore": false
  }
  ```
- **纯文本 / Markdown（`kind: "text"`，正文上限 2 MiB）**：
  ```json
  {
    "kind": "text",
    "documentId": "doc-42",
    "title": "external-dataset-guide.md",
    "mimeType": "text/markdown",
    "content": "# 外部知识库\n..."
  }
  ```
- **安全预览外链（`kind: "url"`，仅允许 `http://` / `https://`）**：
  ```json
  {
    "kind": "url",
    "documentId": "doc-42",
    "title": "external-dataset-guide.md",
    "url": "https://docs.example.com/external-dataset"
  }
  ```

### 4. 单分块读取（`GET /datasets/{datasetId}/documents/{documentId}/chunks/{chunkId}`）

响应示例（HTTP `200`；找不到请返回 HTTP `404`）：

```json
{
  "chunkId": "chunk-101",
  "documentId": "doc-42",
  "content": "FastGPT 支持通过外部知识库插件实时检索远端数据。",
  "title": "外部知识库概览",
  "sourceName": "external-dataset-guide.md",
  "chunkIndex": 0
}
```

### 5. 原始文件下载（`GET /datasets/{datasetId}/documents/{documentId}/download`）

- 直接返回 HTTP `200` 与文件原始二进制流（上限 `20 MiB`）；
- 推荐设置 `Content-Type` 与 `Content-Disposition: attachment; filename*=UTF-8''<url-encoded-name>`。

## 本地开发与构建

```bash
pnpm --filter fastgpt-external-dataset-custom-http test
pnpm --filter fastgpt-external-dataset-custom-http type-check
pnpm --filter fastgpt-external-dataset-custom-http build
pnpm --filter fastgpt-external-dataset-custom-http check
pnpm --filter fastgpt-external-dataset-custom-http pack
```
