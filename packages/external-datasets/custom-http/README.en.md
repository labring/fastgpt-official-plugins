# Custom HTTP Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Use `baseUrl` as the root for all four routes. One `GET /datasets` route serves both `validate` and `listDatasets`. Set `authHeaderName` (default `Authorization`) and `authHeaderValue` for a private API. Put only non-secret headers in `extraHeadersJson`. The plugin remains at `1.0.0` and uses `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` with `@fastgpt-plugin/cli@0.2.3-alpha.4`.

## REST routes

| Route | Event |
| --- | --- |
| `GET /datasets` | `validate` and `listDatasets` |
| `POST /datasets/{datasetId}/search` | `search` |
| `GET /datasets/{datasetId}/documents/{documentId}` | `getDocument` |
| `POST /datasets/{datasetId}/chunks` | `getChunks` |

For search only, implement the first two routes. To keep IDs without enabling reads, set `"capabilities": {"getChunks": false, "getDocument": false}` on the hit. Omitting `documentId` disables document preview only. A chunk with an `id` may still be fetched without a document ID.

A hit or a text or chunk preview can supply `sourceUrl`. For a link-only preview return `kind: "url"` and `url`. Supply an HTTP(S) address reachable by the browser, optionally signed. The browser accesses the URL directly without the plugin's authentication headers.

### 1. List Datasets & Connectivity Check (`GET /datasets`)

Example response (`200 OK`):

```json
{
  "datasets": [
    {
      "id": "ds-prod-docs",
      "name": "Product Help Center",
      "description": "Public customer documentation"
    }
  ],
  "hasMore": false
}
```

### 2. Search (`POST /datasets/{datasetId}/search`)

Request body (`Content-Type: application/json`; optional fields are omitted when unset):

```json
{
  "query": "How do external datasets work?",
  "topK": 10,
  "maxTokens": 3000,
  "scoreThreshold": 0.5,
  "filter": { "env": "prod" },
  "imageUrls": []
}
```

Example response (`200 OK`):

```json
{
  "requestId": "req-001",
  "chunks": [
    {
      "id": "chunk-101",
      "documentId": "doc-42",
      "content": "FastGPT queries external datasets in real time without duplicating chunks.",
      "title": "Overview",
      "sourceName": "external-dataset-guide.md",
      "sourceUrl": "https://docs.example.com/external-dataset",
      "score": 0.86,
      "chunkIndex": 0,
      "metadata": { "category": "guide" }
    }
  ]
}
```

- Only include `score` when the backend provides a real finite relevance score; do not fabricate scores.
- Only `http://` and `https://` `sourceUrl` values are retained; other schemes are stripped.

### 3. Document Preview (`GET /datasets/{datasetId}/documents/{documentId}`)

Supports query parameters `page`, `pageSize`, `chunkId`, and `chunkIndex`, and accepts three discriminated `kind` responses:

- **Paginated chunks (`kind: "chunks"`)**:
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
- **Plain text / Markdown (`kind: "text"`, max 2 MiB)**:
  ```json
  {
    "kind": "text",
    "documentId": "doc-42",
    "title": "external-dataset-guide.md",
    "mimeType": "text/markdown",
    "content": "# External Datasets\n..."
  }
  ```
- **External preview link (`kind: "url"`, `http://` / `https://` only)**:
  ```json
  {
    "kind": "url",
    "documentId": "doc-42",
    "title": "external-dataset-guide.md",
    "url": "https://docs.example.com/external-dataset"
  }
  ```

### 4. Batch retrieval via `POST /datasets/{datasetId}/chunks`

Send 1–100 references per request. A single hover uses the same array. Copy the requested IDs exactly into each response item. The order may change. Only `ok` includes non-empty `content`. A missing or ambiguous match becomes an error for that reference.

Request

```json
{
  "items": [
    { "documentId": "doc-42", "chunkId": "chunk-101" },
    { "chunkId": "chunk-102" },
    { "chunkId": "chunk-103" }
  ]
}
```

Response

```json
{
  "items": [
    { "documentId": "doc-42", "chunkId": "chunk-101", "status": "ok", "content": "FastGPT" },
    { "chunkId": "chunk-102", "status": "not_found" },
    { "chunkId": "chunk-103", "status": "error" }
  ]
}
```

## Local Development and Packaging

```bash
pnpm --filter fastgpt-external-dataset-custom-http test
pnpm --filter fastgpt-external-dataset-custom-http type-check
pnpm --filter fastgpt-external-dataset-custom-http build
pnpm --filter fastgpt-external-dataset-custom-http check
pnpm --filter fastgpt-external-dataset-custom-http pack
```
