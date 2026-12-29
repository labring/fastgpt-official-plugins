# Dify Knowledge Base

Language: [简体中文](./README.zh-CN.md) | [English](./README.en.md)

Use a Dify knowledge base API key beginning with `dataset-` and set `baseUrl` to the API root ending in `/v1`. Verified with Dify 1.13.3.

| Event | Dify request and behavior |
| --- | --- |
| `validate` and `listDatasets` | `GET /datasets` checks connectivity and lists datasets by page. |
| `search` | `POST /datasets/{id}/retrieve` sends only `query`. Dify applies its retrieval, threshold and reranking settings. Q&A segments include both parts. |
| `getChunks` | Each reference uses `GET /datasets/{id}/documents/{documentId}/segments/{chunkId}`. |
| `getDocument` | Reads the document's `segments` by page. The first page also requests a link to the original. |

On the first page the plugin requests the document's `/download` endpoint and tries `/upload-file` only after HTTP 404 or 405. It reads a URL from JSON or a redirect location without following the redirect. Binary responses, missing links and errors leave the segment preview available.

Set Dify's file host to a URL users can reach from their browsers. Reopen the preview to refresh an expired signed URL.

## Batch retrieval and access to originals

This read-only plugin stays at `1.0.0`. Build it with `@fastgpt-plugin/sdk-factory@1.3.0-alpha.5` and `@fastgpt-plugin/cli@0.2.3-alpha.4`. Deploy a plugin server that supports `getChunks`.

Hovering over a citation requests one chunk. The citation list requests 1–100 references per batch. The adapter reads up to four chunks at once and returns a status for each. The browser opens an original file only when permitted and a usable HTTP(S) link exists. FastGPT does not relay the file.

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
