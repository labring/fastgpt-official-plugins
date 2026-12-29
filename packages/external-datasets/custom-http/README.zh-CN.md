# 自定义 HTTP 知识库

语言：[简体中文](./README.zh-CN.md) | [English](./README.en.md)

将 `baseUrl` 指向四条 REST 路由的共同根地址。`GET /datasets` 同时用于连接校验和列表查询。鉴权时配置 `authHeaderName`（默认 `Authorization`）和 `authHeaderValue`。`extraHeadersJson` 仅填写非敏感请求头。插件版本为 `1.0.0`，使用 `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` 和 `@fastgpt-plugin/cli@0.2.3-alpha.4` 构建。

## REST 路由

| 路由 | 事件 |
| --- | --- |
| `GET /datasets` | `validate`、`listDatasets` |
| `POST /datasets/{datasetId}/search` | `search` |
| `GET /datasets/{datasetId}/documents/{documentId}` | `getDocument` |
| `POST /datasets/{datasetId}/chunks` | `getChunks` |

仅需检索时，实现前两条路由即可。如需保留 ID，请在命中项设置 `"capabilities": {"getChunks": false, "getDocument": false}`。省略 `documentId` 只会关闭文档预览，带 `id` 的分块仍能单独回源。

检索命中、文本或分块预览可返回 `sourceUrl`，纯链接预览用 `kind: "url"` 和 `url`。请提供浏览器能打开的 HTTP(S) 地址，可使用临时签名链接。浏览器直接请求该地址，不携带插件的鉴权请求头。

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

### 4. 通过 `POST /datasets/{datasetId}/chunks` 批量读取引用

单次提交 1～100 条，悬浮时也使用数组。响应逐条原样返回请求里的定位 ID，可乱序。只有 `ok` 携带非空 `content`。缺项或重复匹配只影响对应引用。

请求示例

```json
{
  "items": [
    { "documentId": "doc-42", "chunkId": "chunk-101" },
    { "chunkId": "chunk-102" },
    { "chunkId": "chunk-103" }
  ]
}
```

响应示例

```json
{
  "items": [
    { "documentId": "doc-42", "chunkId": "chunk-101", "status": "ok", "content": "FastGPT" },
    { "chunkId": "chunk-102", "status": "not_found" },
    { "chunkId": "chunk-103", "status": "error" }
  ]
}
```

## 本地开发与构建

```bash
pnpm --filter fastgpt-external-dataset-custom-http test
pnpm --filter fastgpt-external-dataset-custom-http type-check
pnpm --filter fastgpt-external-dataset-custom-http build
pnpm --filter fastgpt-external-dataset-custom-http check
pnpm --filter fastgpt-external-dataset-custom-http pack
```
