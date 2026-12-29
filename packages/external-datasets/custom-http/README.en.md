# Custom HTTP Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Generic read-only external dataset adapter (`externalDataset`) for connecting in-house retrieval services, enterprise search backends, or custom knowledge platforms to FastGPT using the **FastGPT Standard External Dataset REST Contract**. It follows the same 6-event lifecycle as the official Dify, RAGFlow, and MaxKB plugins.

## Version Compatibility

| Plugin Version | Contract Version | Notes |
| --- | --- | --- |
| `1.0.0` | FastGPT External Dataset REST v1 | Unified `baseUrl`-based 6-endpoint REST contract (`listDatasets`, `validate`, `search`, `getDocument`, `getChunk`, `downloadDocument`). Compatible with FastGPT v4.18+ and `@fastgpt-plugin/sdk-factory@1.3.0-alpha.4+`. |

## Configuration

| Field | Required | Encrypted | Description |
| --- | :---: | :---: | --- |
| `baseUrl` | Yes | No | Base URL of the service implementing the REST contract below, for example `https://kb.internal.example.com/api/v1` (trailing slashes are trimmed automatically). |
| `authHeaderName` | No | No | HTTP authentication header name (default: `Authorization`). |
| `authHeaderValue` | No | Yes | Secret authentication header value (stored encrypted), for example `Bearer your-token`. |
| `extraHeadersJson` | No | No | Optional JSON object of additional HTTP headers with string values, for example `{"X-Tenant":"acme"}`. |

## Standard 6-Endpoint REST Contract

Implement the following routes under `{baseUrl}`:

| Event | Method and Path | Required | Description |
| --- | --- | :---: | --- |
| `validate` / `listDatasets` | `GET {baseUrl}/datasets?page=1&pageSize=20&keyword=` | **Yes** | `validate` requests `page=1&pageSize=1`; `listDatasets` passes `page`, `pageSize`, and optional `keyword`. |
| `search` | `POST {baseUrl}/datasets/{datasetId}/search` | **Yes** | Executes read-only retrieval and returns a normalized `chunks` array. |
| `getDocument` | `GET {baseUrl}/datasets/{datasetId}/documents/{documentId}?page=1&pageSize=20` | Optional* | Returns document preview data (`chunks`, `text`, or `url`). |
| `getChunk` | `GET {baseUrl}/datasets/{datasetId}/documents/{documentId}/chunks/{chunkId}` | Optional* | Fetches a single cited chunk on demand. |
| `downloadDocument` | `GET {baseUrl}/datasets/{datasetId}/documents/{documentId}/download` | Optional* | Streams the original binary file (capped at 20 MiB). |

> \* **Minimal integration & graceful degradation**: If your backend only supports listing and retrieval, implement `GET /datasets` and `POST /datasets/{datasetId}/search` and **omit `documentId`** from returned chunks. FastGPT automatically disables chunk inspection, document preview, and file download actions without errors while still displaying any valid `http(s)://` `sourceUrl` links.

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

### 4. Single Chunk Lookup (`GET /datasets/{datasetId}/documents/{documentId}/chunks/{chunkId}`)

Example response (`200 OK`; return `404` when missing):

```json
{
  "chunkId": "chunk-101",
  "documentId": "doc-42",
  "content": "FastGPT queries external datasets in real time without duplicating chunks.",
  "title": "Overview",
  "sourceName": "external-dataset-guide.md",
  "chunkIndex": 0
}
```

### 5. Source File Download (`GET /datasets/{datasetId}/documents/{documentId}/download`)

- Return HTTP `200` with the raw binary file body (maximum `20 MiB`).
- Set `Content-Type` and `Content-Disposition: attachment; filename*=UTF-8''<url-encoded-name>`.

## Local Development and Packaging

```bash
pnpm --filter fastgpt-external-dataset-custom-http test
pnpm --filter fastgpt-external-dataset-custom-http type-check
pnpm --filter fastgpt-external-dataset-custom-http build
pnpm --filter fastgpt-external-dataset-custom-http check
pnpm --filter fastgpt-external-dataset-custom-http pack
```
