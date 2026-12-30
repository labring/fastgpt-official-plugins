import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InputType as createPresignedUrlInputType,
  tool as createPresignedUrlTool,
} from "../children/createPresignedUrl/src";
import {
  InputType as getObjectTextInputType,
  tool as getObjectTextTool,
} from "../children/getObjectText/src";
import {
  InputType as listObjectsInputType,
  tool as listObjectsTool,
} from "../children/listObjects/src";
import {
  InputType as uploadTextObjectInputType,
  tool as uploadTextObjectTool,
} from "../children/uploadTextObject/src";
import {
  assertTextSize,
  createObjectStorageClient,
  createPresignedObjectUrl,
  getObjectText,
  listObjects,
  normalizeExpiresIn,
  normalizeObjectKey,
  type ObjectStorageClient,
  redactObjectStorageSecrets,
  uploadTextObject,
} from "../client";

function createMockClient(
  overrides: Partial<ObjectStorageClient> = {},
): ObjectStorageClient {
  return {
    listObjectsV2: vi.fn(),
    putObject: vi.fn(),
    headObject: vi.fn(),
    getObject: vi.fn(),
    presignGetObject: vi.fn(),
    ...overrides,
  };
}

describe("objectStorage toolset", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exports all tool callbacks", () => {
    expect(typeof listObjectsTool).toBe("function");
    expect(typeof uploadTextObjectTool).toBe("function");
    expect(typeof getObjectTextTool).toBe("function");
    expect(typeof createPresignedUrlTool).toBe("function");
  });

  it("validates child inputs", () => {
    const base = {
      endpoint: "https://s3.example.com",
      region: "us-east-1",
      accessKeyId: "access-key",
      secretAccessKey: "secret-key",
      bucket: "docs",
    };

    expect(listObjectsInputType.safeParse(base).success).toBe(true);
    expect(
      uploadTextObjectInputType.safeParse({
        ...base,
        key: "a.txt",
        text: "hello",
      }).success,
    ).toBe(true);
    expect(
      getObjectTextInputType.safeParse({ ...base, key: "a.txt" }).success,
    ).toBe(true);
    expect(
      createPresignedUrlInputType.safeParse({ ...base, key: "a.txt" }).success,
    ).toBe(true);
  });

  it("normalizes safe object keys", () => {
    expect(normalizeObjectKey(" docs//2026/report.txt ")).toBe(
      "docs/2026/report.txt",
    );
    expect(normalizeObjectKey("docs\\2026\\report.txt")).toBe(
      "docs/2026/report.txt",
    );
  });

  it("rejects unsafe object keys", () => {
    expect(() => normalizeObjectKey("")).toThrow("Object key cannot be empty");
    expect(() => normalizeObjectKey("/etc/passwd")).toThrow(
      "Object key must be relative",
    );
    expect(() => normalizeObjectKey("C:\\Users\\secret.txt")).toThrow(
      "Object key must be relative",
    );
    expect(() => normalizeObjectKey("../secret.txt")).toThrow(
      "Object key cannot contain parent directory segments",
    );
  });

  it("enforces text size limits", () => {
    expect(() => assertTextSize("hello", 5)).not.toThrow();
    expect(() => assertTextSize("hello", 4)).toThrow("Text size exceeds limit");
  });

  it("caps presigned URL expiration", () => {
    expect(normalizeExpiresIn()).toBe(900);
    expect(normalizeExpiresIn(9999999)).toBe(604800);
  });

  it("redacts secrets in errors", () => {
    const message =
      "failed accessKeyId=AKIA_TEST&secretAccessKey=SECRET&X-Amz-Signature=abc&X-Amz-Credential=cred";

    expect(redactObjectStorageSecrets(message)).toBe(
      "failed accessKeyId=[REDACTED]&secretAccessKey=[REDACTED]&X-Amz-Signature=[REDACTED]&X-Amz-Credential=[REDACTED]",
    );
  });

  it("lists objects using a mocked client", async () => {
    const client = createMockClient({
      listObjectsV2: vi.fn(async () => ({
        Contents: [
          {
            Key: "docs/a.txt",
            Size: 5,
            LastModified: new Date("2026-01-01T00:00:00.000Z"),
            ETag: "etag",
            StorageClass: "STANDARD",
          },
        ],
        IsTruncated: false,
      })),
    });

    await expect(
      listObjects({ client, bucket: "docs", prefix: "docs", maxKeys: 10 }),
    ).resolves.toEqual({
      objects: [
        {
          key: "docs/a.txt",
          size: 5,
          lastModified: "2026-01-01T00:00:00.000Z",
          eTag: "etag",
          storageClass: "STANDARD",
        },
      ],
      isTruncated: false,
      nextContinuationToken: null,
    });
  });

  it("uploads text using a mocked client", async () => {
    const client = createMockClient({
      putObject: vi.fn(async () => ({
        ETag: "etag",
        VersionId: "v1",
      })),
    });

    await expect(
      uploadTextObject({
        client,
        bucket: "docs",
        key: "a.txt",
        text: "hello",
        maxTextSize: 10,
      }),
    ).resolves.toEqual({
      key: "a.txt",
      bucket: "docs",
      size: 5,
      eTag: "etag",
      versionId: "v1",
    });
  });

  it("downloads text using a mocked client", async () => {
    const client = createMockClient({
      headObject: vi.fn(async () => ({ ContentLength: 5 })),
      getObject: vi.fn(async () => ({
        text: "hello",
        ContentType: "text/plain",
        LastModified: new Date("2026-01-01T00:00:00.000Z"),
        ETag: "etag",
      })),
    });

    await expect(
      getObjectText({
        client,
        bucket: "docs",
        key: "a.txt",
        maxTextSize: 10,
      }),
    ).resolves.toEqual({
      key: "a.txt",
      bucket: "docs",
      text: "hello",
      contentType: "text/plain",
      size: 5,
      lastModified: "2026-01-01T00:00:00.000Z",
      eTag: "etag",
    });
  });

  it("creates a real SigV4 presigned URL", async () => {
    const client = createObjectStorageClient({
      endpoint: "https://s3.example.com",
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      bucket: "docs",
      forcePathStyle: true,
    });

    const result = await createPresignedObjectUrl({
      client,
      bucket: "docs",
      key: "folder/a b.txt",
      expiresIn: 60,
    });

    expect(result.key).toBe("folder/a b.txt");
    expect(result.bucket).toBe("docs");
    expect(result.expiresIn).toBe(60);

    const parsed = new URL(result.url);
    expect(parsed.origin).toBe("https://s3.example.com");
    expect(parsed.pathname).toBe("/docs/folder/a%20b.txt");
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(parsed.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(parsed.searchParams.get("X-Amz-Signature")).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("executes signed S3 HTTP requests via global fetch", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (init?.method === "GET" && url.includes("list-type=2")) {
          return new Response(
            `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>docs/a &amp; b.txt</Key>
    <LastModified>2026-01-01T00:00:00.000Z</LastModified>
    <ETag>&quot;abc123&quot;</ETag>
    <Size>11</Size>
    <StorageClass>STANDARD</StorageClass>
  </Contents>
</ListBucketResult>`,
            { status: 200 },
          );
        }
        if (init?.method === "PUT") {
          return new Response("", {
            status: 200,
            headers: { etag: '"put-etag"', "x-amz-version-id": "v2" },
          });
        }
        if (init?.method === "HEAD") {
          return new Response("", {
            status: 200,
            headers: { "content-length": "5" },
          });
        }
        return new Response("hello", {
          status: 200,
          headers: {
            "content-type": "text/plain",
            etag: '"get-etag"',
            "last-modified": "Thu, 01 Jan 2026 00:00:00 GMT",
          },
        });
      }),
    );

    const client = createObjectStorageClient({
      endpoint: "https://s3.example.com",
      region: "us-east-1",
      accessKeyId: "AKIA_TEST",
      secretAccessKey: "SECRET_TEST",
      bucket: "docs",
      forcePathStyle: false,
    });

    const listed = await listObjects({
      client,
      bucket: "docs",
      prefix: "docs",
      maxKeys: 10,
    });
    expect(listed.objects).toEqual([
      {
        key: "docs/a & b.txt",
        size: 11,
        lastModified: "2026-01-01T00:00:00.000Z",
        eTag: '"abc123"',
        storageClass: "STANDARD",
      },
    ]);
    expect(calls[0]?.url).toBe(
      "https://docs.s3.example.com/?list-type=2&max-keys=10&prefix=docs",
    );
    expect(
      (calls[0]?.init?.headers as Record<string, string>).authorization,
    ).toContain("AWS4-HMAC-SHA256 Credential=AKIA_TEST/");

    const uploaded = await uploadTextObject({
      client,
      bucket: "docs",
      key: "docs/hello.txt",
      text: "hello",
    });
    expect(uploaded).toEqual({
      key: "docs/hello.txt",
      bucket: "docs",
      size: 5,
      eTag: '"put-etag"',
      versionId: "v2",
    });

    const fetched = await getObjectText({
      client,
      bucket: "docs",
      key: "docs/hello.txt",
    });
    expect(fetched).toEqual({
      key: "docs/hello.txt",
      bucket: "docs",
      text: "hello",
      contentType: "text/plain",
      size: 5,
      lastModified: "2026-01-01T00:00:00.000Z",
      eTag: '"get-etag"',
    });
  });
});
