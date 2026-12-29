# Dify Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Read-only external dataset plugin (`externalDataset`) for Dify Knowledge Bases. It supports listing remote datasets, validating connectivity, real-time retrieval, on-demand chunk lookup, paginated document preview, and proxied source file downloads.

## Version Compatibility

| Plugin Version | Capability Scope | Compatible Dify Versions | Protocol Notes |
| --- | --- | --- | --- |
| `1.0.0` | Validation, listing, retrieval, chunk lookup, document preview | Dify `v0.10+` / `v1.x` (Cloud `https://api.dify.ai/v1` and self-hosted) | Uses the Dify Knowledge Base Service API under `/v1/datasets/*`. |
| `1.0.0` | Source file download (`downloadDocument`) | **Verified on Dify `1.13.3+`** (unavailable on earlier releases such as `1.9.2`) | Calls `/download` first and automatically falls back to `/upload-file` on HTTP `404`/`405`; if both return `404`/`405`, reports that the document has no uploaded file or the Dify version does not expose file download. |

> If a future Dify release introduces breaking API changes, a new plugin version will be published. Choose the plugin version in the Marketplace version dropdown that matches your deployed Dify version.

## Capabilities and Authentication

Provide a **Dify Dataset API Key** (typically prefixed with `dataset-`, generated under **Knowledge → API** in Dify). All API requests authenticate with `Authorization: Bearer <apiKey>`.

| Event | Supported | Dify Upstream Endpoint | Notes |
| --- | :---: | --- | --- |
| `validate` | Yes | `GET /datasets?page=1&limit=1` | Verifies endpoint reachability and API key validity |
| `listDatasets` | Yes | `GET /datasets?page=&limit=&keyword=` | Lists remote datasets with pagination and keyword filtering |
| `search` | Yes | `POST /datasets/{datasetId}/retrieve` | Sends `query` only so Dify's own retrieval and rerank settings apply; appends Q&A answer text when present |
| `getDocument` | Yes | `GET /datasets/{datasetId}/documents/{documentId}/segments` | Paginates document segments for source preview |
| `getChunk` | Yes | `GET /datasets/{datasetId}/documents/{documentId}/segments/{chunkId}` | Fetches a single cited chunk on demand |
| `downloadDocument` | Yes | `GET /datasets/{datasetId}/documents/{documentId}/download` (fallback: `/upload-file`) | Proxies the original file up to 20 MiB; forwards the Bearer header only when the file URL shares the same origin as `baseUrl` |

## Configuration

| Field | Required | Encrypted | Description |
| --- | :---: | :---: | --- |
| `baseUrl` | Yes | No | Dify Knowledge Base API base URL (default: `https://api.dify.ai/v1`). For self-hosted deployments, include the `/v1` suffix (for example `http://your-dify-host/v1`). |
| `apiKey` | Yes | Yes | Dify Dataset API Key (starts with `dataset-`). Do not use a Dify App API key. |

## Notes

- **Read-only integration**: Document ingestion, editing, and deletion remain managed inside Dify.
- **Upstream retrieval defaults**: `search` intentionally forwards only `query` so Dify's per-dataset retrieval configuration is preserved. When mixed with native or other external datasets in FastGPT, FastGPT reranks merged candidates and enforces the configured token budget.
- **Download availability**: Only file-uploaded documents provide downloadable source files. Web-synced or plain-text documents without stored files cannot be downloaded.

## Local Development and Packaging

```bash
pnpm --filter fastgpt-external-dataset-dify test
pnpm --filter fastgpt-external-dataset-dify type-check
pnpm --filter fastgpt-external-dataset-dify build
pnpm --filter fastgpt-external-dataset-dify check
pnpm --filter fastgpt-external-dataset-dify pack
```

## References

- [Dify Maintain Dataset via API](https://docs.dify.ai/guides/knowledge-base/maintain-dataset-via-api)
