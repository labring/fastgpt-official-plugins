import type {
  ExternalDatasetGetChunksInputType,
  ExternalDatasetGetChunksResultType,
} from "@fastgpt-plugin/sdk-factory";

type ChunkResult = ExternalDatasetGetChunksResultType["items"][number];

/** 只提供单块接口的上游按四路并发读取。保留请求身份和顺序，一条异常只影响该条。 */
export async function fetchDocumentChunks(
  { items }: ExternalDatasetGetChunksInputType,
  read: (item: {
    documentId: string;
    chunkId: string;
  }) => Promise<string | undefined>,
): Promise<ExternalDatasetGetChunksResultType> {
  const results = new Array<ChunkResult>(items.length);
  const pending = items.entries();
  async function worker() {
    for (const [index, item] of pending) {
      const { documentId, chunkId } = item;
      if (!documentId) {
        results[index] = { ...item, status: "error" };
        continue;
      }
      try {
        const content = await read({ documentId, chunkId });
        results[index] = content?.trim()
          ? { ...item, status: "ok", content }
          : { ...item, status: "not_found" };
      } catch (error) {
        const missing =
          error instanceof Error &&
          "httpStatus" in error &&
          error.httpStatus === 404;
        results[index] = { ...item, status: missing ? "not_found" : "error" };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
  return { items: results };
}
