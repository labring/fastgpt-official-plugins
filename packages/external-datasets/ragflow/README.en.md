# RAGFlow Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Set `baseUrl` to the RAGFlow server and supply `apiKey`. The plugin adds `/api/v1` if needed. Verified with RAGFlow 0.20.5.

| Event | RAGFlow request and behavior |
| --- | --- |
| `validate` and `listDatasets` | `GET /datasets` checks connectivity and lists accessible datasets by page. |
| `search` | `POST /retrieval` sends `question`, one dataset in `dataset_ids` and `page: 1`. RAGFlow supplies the other defaults. |
| `getChunks` | Reads `GET /chunks/{chunkId}` under the document, with a filtered list query for older versions. |
| `getDocument` | Reads `GET /datasets/{id}/documents/{documentId}/chunks` by page. |

Only HTTP 404/405 or an explicit route error triggers `/chunks?id={chunkId}&page=1&page_size=1`. Authentication failures, `ModelNotFound` and timeouts do not trigger a list query. Only matching chunks from the requested document are returned.

The file API requires server credentials. This plugin supports chunk and document previews and keeps that API out of browser links.

## Batch retrieval and access to originals

This read-only plugin stays at `1.0.0`. Build it with `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` and `@fastgpt-plugin/cli@0.2.3-alpha.4`. Deploy a plugin server that supports `getChunks`.

Hovering over a citation requests one chunk. The citation list requests 1–100 references per batch. The adapter reads up to four chunks at once and returns a status for each. The browser opens an original file only when permitted and a usable HTTP(S) link exists. FastGPT does not relay the file.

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
