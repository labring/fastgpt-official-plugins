# RAGFlow Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Read-only external dataset plugin (`externalDataset`) for RAGFlow. It supports listing datasets, connectivity validation, real-time retrieval, on-demand chunk lookup, paginated document preview, and proxied source file downloads.

## Version Compatibility

| Plugin Version | Compatible RAGFlow Versions | Protocol Notes |
| --- | --- | --- |
| `1.0.0` | RAGFlow `v0.13+` – `v0.20+` (HTTP API `/api/v1`) | Calls `/chunks/{chunkId}` for direct chunk lookup and automatically falls back to `/chunks?id={chunkId}` with strict chunk ID verification when RAGFlow (e.g. `0.20.5`) returns HTTP `404`/`405` or an HTTP `200` `code=100` `MethodNotAllowed`/`NotFound` envelope. |

> If a future RAGFlow release introduces breaking `/api/v1` API changes, a new plugin version will be published. Choose the plugin version in the Marketplace version dropdown that matches your RAGFlow deployment.

## Capabilities and Authentication

Provide a **RAGFlow API Key** generated from your RAGFlow account API settings. Requests authenticate with `Authorization: Bearer <apiKey>` and verify both HTTP status codes and RAGFlow's `code === 0` envelope.

| Event | Supported | RAGFlow Upstream Endpoint | Notes |
| --- | :---: | --- | --- |
| `validate` | Yes | `GET /api/v1/datasets?page=1&page_size=1` | Checks reachability, authentication, and `code === 0` |
| `listDatasets` | Yes | `GET /api/v1/datasets?page=&page_size=&name=` | Paginates remote datasets with optional name filtering |
| `search` | Yes | `POST /api/v1/retrieval` | Sends `question` and `dataset_ids`, preserving RAGFlow's retrieval defaults |
| `getDocument` | Yes | `GET /api/v1/datasets/{datasetId}/documents/{documentId}/chunks` | Paginates document chunks for source preview |
| `getChunk` | Yes | `GET /api/v1/datasets/{datasetId}/documents/{documentId}/chunks/{chunkId}` (fallback: `?id=`) | Fetches a single cited chunk on demand |
| `downloadDocument` | Yes | `GET /api/v1/datasets/{datasetId}/documents/{documentId}` | Proxies original files up to 20 MiB and detects HTTP 200 JSON error envelopes |

## Configuration

| Field | Required | Encrypted | Description |
| --- | :---: | :---: | --- |
| `baseUrl` | Yes | No | RAGFlow server base URL, for example `http://ragflow.example.com` (works with or without a trailing `/api/v1`). |
| `apiKey` | Yes | Yes | RAGFlow Bearer API Key. |

## Notes

- **Read-only integration**: Upload, parsing, and chunk editing remain managed inside RAGFlow.
- **Envelope error checking**: RAGFlow may return HTTP `200` with a non-zero `code` on auth or missing-document errors; both JSON and download calls surface the upstream error message.
- **Download size limit**: Proxied source file downloads are capped at `20 MiB`.

## Local Development and Packaging

```bash
pnpm --filter fastgpt-external-dataset-ragflow test
pnpm --filter fastgpt-external-dataset-ragflow type-check
pnpm --filter fastgpt-external-dataset-ragflow build
pnpm --filter fastgpt-external-dataset-ragflow check
pnpm --filter fastgpt-external-dataset-ragflow pack
```

## References

- [RAGFlow HTTP API Reference](https://ragflow.io/docs/dev/http_api_reference)
