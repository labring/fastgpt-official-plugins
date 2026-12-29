# MaxKB Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Read-only external dataset plugin (`externalDataset`) for MaxKB. It supports MaxKB `v1`, `v2`, and `v3` APIs, including connectivity validation, dataset listing, hit-test retrieval, and—when configured with a v2/v3 Admin Token—on-demand chunk lookup, paginated document preview, and original file downloads.

## Version Compatibility

Upstream capabilities vary across MaxKB major versions and credential types. Choose `apiVersion` and `apiKey` according to the matrix below:

| Plugin Version | MaxKB Version | Credential Type | `validate` | `listDatasets` | `search` | `getChunk` | `getDocument` | `downloadDocument` |
| --- | --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `1.0.0` | **MaxKB v2 / v3** (`apiVersion=v2`) | **Admin Bearer Token** (recommended) | Yes | Yes | Yes | Yes | Yes | Yes (uploaded files only) |
| `1.0.0` | **MaxKB v3** (`apiVersion=v2`) | **Chat User API Key** (`chat-*`) | Yes | Yes | Yes | No* | No* | No* |
| `1.0.0` | **MaxKB v1** (`apiVersion=v1`) | **Admin Token / API Key** | Yes | Yes | Yes | Yes | Yes | No (unavailable in v1) |

> \* **Why `chat-` API keys cannot read chunks/documents or download files**: MaxKB v3's external chat-user API only exposes `/chat/api/v3/knowledge_mcp` (`list_knowledge`) and `/chat/api/v3/knowledge/{id}/retrieve`. When using a `chat-` key, this plugin omits `documentId` in `search` results so FastGPT cleanly operates in search-only mode. Use an Admin Token to enable full chunk inspection, source preview, and file downloads.

## Upstream Endpoints

| Mode | MaxKB Endpoints |
| --- | --- |
| **v2 / v3 Admin Token** | List: `GET /admin/api/workspace/{workspaceId}/knowledge/{page}/{pageSize}?folder_id={workspaceId}`<br/>Search: `POST /admin/api/workspace/{workspaceId}/knowledge/{id}/hit_test` (v2.10+ / v3.0+; automatically falls back to `PUT` on Method Not Allowed for earlier v2 releases such as `2.4.1`)<br/>Document: `GET /admin/api/workspace/{workspaceId}/knowledge/{id}/document/{docId}/paragraph/{page}/{pageSize}`<br/>Chunk: `GET /admin/api/workspace/{workspaceId}/knowledge/{id}/document/{docId}/paragraph/{chunkId}`<br/>Download: `GET /admin/api/workspace/{workspaceId}/knowledge/{id}/document/{docId}/download_source_file` |
| **v3 `chat-` API Key** | List: `POST /chat/api/v3/knowledge_mcp` (JSON-RPC `list_knowledge`, supports both JSON and SSE responses)<br/>Search: `POST /chat/api/v3/knowledge/{id}/retrieve` |
| **v1 Admin Mode** | List: `GET /api/dataset/{page}/{pageSize}`<br/>Search: `PUT /api/dataset/{id}/hit_test`<br/>Document: `GET /api/dataset/{id}/document/{docId}/paragraph/{page}/{pageSize}`<br/>Chunk: `GET /api/dataset/{id}/document/{docId}/paragraph/{chunkId}` |

## Configuration

| Field | Required | Encrypted | Description |
| --- | :---: | :---: | --- |
| `baseUrl` | Yes | No | MaxKB server base URL, for example `http://127.0.0.1:8080`. |
| `apiKey` | Yes | Yes | MaxKB Admin Bearer Token (recommended for full chunk, document, and download support) or a MaxKB v3 Chat User API key (`chat-*`, search-only). |
| `apiVersion` | Yes | No | Select `v2` for MaxKB v2/v3 (default; auto-detects `chat-` keys vs Admin Tokens) or `v1` for legacy MaxKB v1. |
| `workspaceId` | No | No | MaxKB v2/v3 workspace ID (default: `default`; used with Admin Tokens). |

## Notes

- **Uploaded files only**: MaxKB's `download_source_file` endpoint only works for manually uploaded document files; web-crawled or manually authored documents return a "File not exist" error.
- **Filenames and size cap**: Percent-encoded filenames in `Content-Disposition` are decoded automatically, and downloads are bounded to `20 MiB`.
- **Token rotation**: Refresh the saved credential if your MaxKB Admin Token expires.

## Local Development and Packaging

```bash
pnpm --filter fastgpt-external-dataset-maxkb test
pnpm --filter fastgpt-external-dataset-maxkb type-check
pnpm --filter fastgpt-external-dataset-maxkb build
pnpm --filter fastgpt-external-dataset-maxkb check
pnpm --filter fastgpt-external-dataset-maxkb pack
```

## References

- [MaxKB Official Documentation](https://maxkb.cn/docs/)
