# MaxKB Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Set `baseUrl` to the server root. Enter `apiKey` without a `Bearer` prefix. Choose `apiVersion` according to both the server version and the credential.

| Server and credential | Setting | Retrieval | Citations |
| --- | --- | --- | --- |
| v1 admin login token | `v1` | `PUT /api/dataset/{id}/hit_test` with the raw token | Chunks and document preview |
| v2/v3 admin token | `v2`, `workspaceId` defaults to `default` | `POST /admin/api/workspace/{workspaceId}/knowledge/{id}/hit_test` with Bearer authentication | Chunks and document preview |
| v3 chat user key beginning with `chat-` | `v2` | `POST /chat/api/v3/knowledge/{id}/retrieve` | Search only |

`validate` checks connectivity and `listDatasets` lists knowledge bases. Chat keys use `knowledge_mcp` with JSON or SSE. `search` sends `query_text`, `top_number: 10`, `similarity: 0` and `search_mode: "embedding"`.

The v2/v3 admin API retries with PUT only when the server explicitly rejects POST. The digits `405` in a business error do not trigger a retry. Admin mode was verified with v1.10.15 and v2.4.1.

Admins use `getChunks` for `paragraph/{chunkId}` and `getDocument` for `paragraph/{page}/{pageSize}`. Chat keys disable both events per hit. None of these modes provide direct browser links to the original file.

## Batch retrieval and access to originals

This read-only plugin stays at `1.0.0`. Build it with `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` and `@fastgpt-plugin/cli@0.2.3-alpha.4`. Deploy a plugin server that supports `getChunks`.

Hovering over a citation requests one chunk. The citation list requests 1–100 references per batch. The adapter reads up to four chunks at once and returns a status for each. The browser opens an original file only when permitted and a usable HTTP(S) link exists. FastGPT does not relay the file.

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
