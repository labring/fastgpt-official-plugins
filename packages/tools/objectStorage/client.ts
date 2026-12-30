import { createHash, createHmac } from "node:crypto";

const DEFAULT_MAX_TEXT_SIZE = 1024 * 1024;
const DEFAULT_PRESIGNED_EXPIRES_IN = 900;
const MAX_PRESIGNED_EXPIRES_IN = 7 * 24 * 60 * 60;
const SECRET_FIELD_PATTERN =
  /(accessKeyId|secretAccessKey|access_key|secret_key|signature|credential|x-amz-signature)=([^&\s]+)/gi;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export type ObjectStorageConfig = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  forcePathStyle?: boolean | null | undefined;
};

export type ObjectStorageListItem = {
  Key?: string | undefined;
  Size?: number | undefined;
  LastModified?: Date | undefined;
  ETag?: string | undefined;
  StorageClass?: string | undefined;
};

export type ObjectStorageListResult = {
  Contents?: ObjectStorageListItem[] | undefined;
  IsTruncated?: boolean | undefined;
  NextContinuationToken?: string | undefined;
};

export type ObjectStoragePutResult = {
  ETag?: string | undefined;
  VersionId?: string | undefined;
};

export type ObjectStorageHeadResult = {
  ContentLength?: number | undefined;
  ContentType?: string | undefined;
  LastModified?: Date | undefined;
  ETag?: string | undefined;
};

export type ObjectStorageGetResult = {
  text: string;
  ContentType?: string | undefined;
  LastModified?: Date | undefined;
  ETag?: string | undefined;
};

export type ObjectStorageClient = {
  listObjectsV2(params: {
    bucket: string;
    prefix?: string | undefined;
    maxKeys?: number | undefined;
  }): Promise<ObjectStorageListResult>;
  putObject(params: {
    bucket: string;
    key: string;
    body: string;
    contentType: string;
  }): Promise<ObjectStoragePutResult>;
  headObject(params: {
    bucket: string;
    key: string;
  }): Promise<ObjectStorageHeadResult>;
  getObject(params: {
    bucket: string;
    key: string;
  }): Promise<ObjectStorageGetResult>;
  presignGetObject(params: {
    bucket: string;
    key: string;
    expiresIn: number;
    now?: Date | undefined;
  }): Promise<string>;
};

export function createObjectStorageClient({
  endpoint,
  region,
  accessKeyId,
  secretAccessKey,
  forcePathStyle,
}: ObjectStorageConfig): ObjectStorageClient {
  const normalizedConfig = {
    endpoint,
    region: region.trim(),
    accessKeyId,
    secretAccessKey,
    forcePathStyle: forcePathStyle ?? false,
  };

  return {
    async listObjectsV2({ bucket, prefix, maxKeys }) {
      const query: Record<string, string> = {
        "list-type": "2",
      };
      if (prefix !== undefined) {
        query.prefix = prefix;
      }
      if (maxKeys !== undefined) {
        query["max-keys"] = String(maxKeys);
      }

      const response = await sendSignedS3Request(normalizedConfig, {
        method: "GET",
        bucket,
        query,
      });
      const xml = await response.text();
      return parseListObjectsV2Xml(xml);
    },

    async putObject({ bucket, key, body, contentType }) {
      const response = await sendSignedS3Request(normalizedConfig, {
        method: "PUT",
        bucket,
        key,
        body,
        contentType,
      });

      return {
        ETag: response.headers.get("etag") ?? undefined,
        VersionId: response.headers.get("x-amz-version-id") ?? undefined,
      };
    },

    async headObject({ bucket, key }) {
      const response = await sendSignedS3Request(normalizedConfig, {
        method: "HEAD",
        bucket,
        key,
      });

      const contentLengthHeader = response.headers.get("content-length");
      const parsedLength =
        contentLengthHeader !== null ? Number(contentLengthHeader) : undefined;
      const lastModifiedHeader = response.headers.get("last-modified");

      return {
        ContentLength:
          parsedLength !== undefined && Number.isFinite(parsedLength)
            ? parsedLength
            : undefined,
        ContentType: response.headers.get("content-type") ?? undefined,
        LastModified: parseHttpDate(lastModifiedHeader),
        ETag: response.headers.get("etag") ?? undefined,
      };
    },

    async getObject({ bucket, key }) {
      const response = await sendSignedS3Request(normalizedConfig, {
        method: "GET",
        bucket,
        key,
      });

      const text = await response.text();
      const lastModifiedHeader = response.headers.get("last-modified");

      return {
        text,
        ContentType: response.headers.get("content-type") ?? undefined,
        LastModified: parseHttpDate(lastModifiedHeader),
        ETag: response.headers.get("etag") ?? undefined,
      };
    },

    async presignGetObject({ bucket, key, expiresIn, now }) {
      return createSigV4PresignedUrl(normalizedConfig, {
        method: "GET",
        bucket,
        key,
        expiresIn,
        now,
      });
    },
  };
}

export async function listObjects({
  client,
  bucket,
  prefix,
  maxKeys,
}: {
  client: ObjectStorageClient;
  bucket: string;
  prefix?: string | null | undefined;
  maxKeys?: number | undefined;
}) {
  const normalizedPrefix = prefix ? normalizeObjectKey(prefix) : undefined;
  const response = await client.listObjectsV2({
    bucket,
    prefix: normalizedPrefix,
    maxKeys,
  });

  return {
    objects: (response.Contents ?? []).map((item) => ({
      key: item.Key ?? "",
      size: item.Size ?? 0,
      lastModified: item.LastModified?.toISOString() ?? null,
      eTag: item.ETag ?? null,
      storageClass: item.StorageClass ?? null,
    })),
    isTruncated: response.IsTruncated ?? false,
    nextContinuationToken: response.NextContinuationToken ?? null,
  };
}

export async function uploadTextObject({
  client,
  bucket,
  key,
  text,
  contentType,
  maxTextSize,
}: {
  client: ObjectStorageClient;
  bucket: string;
  key: string;
  text: string;
  contentType?: string | null | undefined;
  maxTextSize?: number | null | undefined;
}) {
  const normalizedKey = normalizeObjectKey(key);
  assertTextSize(text, maxTextSize);

  const response = await client.putObject({
    bucket,
    key: normalizedKey,
    body: text,
    contentType: contentType?.trim() || "text/plain; charset=utf-8",
  });

  return {
    key: normalizedKey,
    bucket,
    size: byteLength(text),
    eTag: response.ETag ?? null,
    versionId: response.VersionId ?? null,
  };
}

export async function getObjectText({
  client,
  bucket,
  key,
  maxTextSize,
}: {
  client: ObjectStorageClient;
  bucket: string;
  key: string;
  maxTextSize?: number | null;
}) {
  const normalizedKey = normalizeObjectKey(key);
  const maxBytes = normalizeMaxTextSize(maxTextSize);
  const head = await client.headObject({
    bucket,
    key: normalizedKey,
  });

  if (head.ContentLength !== undefined && head.ContentLength > maxBytes) {
    throw new Error(`Object text size exceeds limit of ${maxBytes} bytes`);
  }

  const response = await client.getObject({
    bucket,
    key: normalizedKey,
  });

  const text = response.text ?? "";
  assertTextSize(text, maxBytes);

  return {
    key: normalizedKey,
    bucket,
    text,
    contentType: response.ContentType ?? null,
    size: byteLength(text),
    lastModified: response.LastModified?.toISOString() ?? null,
    eTag: response.ETag ?? null,
  };
}

export async function createPresignedObjectUrl({
  client,
  bucket,
  key,
  expiresIn,
}: {
  client: ObjectStorageClient;
  bucket: string;
  key: string;
  expiresIn?: number | null;
}) {
  const normalizedKey = normalizeObjectKey(key);
  const normalizedExpiresIn = normalizeExpiresIn(expiresIn);
  const url = await client.presignGetObject({
    bucket,
    key: normalizedKey,
    expiresIn: normalizedExpiresIn,
  });

  return {
    key: normalizedKey,
    bucket,
    url,
    expiresIn: normalizedExpiresIn,
  };
}

export function normalizeObjectKey(key: string): string {
  if (typeof key !== "string") {
    throw new Error("Object key is required");
  }

  const normalized = key
    .replaceAll("\\", "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== ".")
    .join("/");

  if (!normalized) {
    throw new Error("Object key cannot be empty");
  }

  if (
    key.startsWith("/") ||
    key.startsWith("\\") ||
    /^[a-zA-Z]:[\\/]/.test(key)
  ) {
    throw new Error("Object key must be relative");
  }

  if (normalized.split("/").some((segment) => segment === "..")) {
    throw new Error("Object key cannot contain parent directory segments");
  }

  return normalized;
}

export function normalizeMaxTextSize(maxTextSize?: number | null): number {
  if (maxTextSize === undefined || maxTextSize === null) {
    return DEFAULT_MAX_TEXT_SIZE;
  }

  if (!Number.isInteger(maxTextSize) || maxTextSize <= 0) {
    throw new Error("maxTextSize must be a positive integer");
  }

  return maxTextSize;
}

export function normalizeExpiresIn(expiresIn?: number | null): number {
  if (expiresIn === undefined || expiresIn === null) {
    return DEFAULT_PRESIGNED_EXPIRES_IN;
  }

  if (!Number.isInteger(expiresIn) || expiresIn <= 0) {
    throw new Error("expiresIn must be a positive integer");
  }

  return Math.min(expiresIn, MAX_PRESIGNED_EXPIRES_IN);
}

export function assertTextSize(
  text: string,
  maxTextSize?: number | null,
): void {
  const maxBytes = normalizeMaxTextSize(maxTextSize);
  const size = byteLength(text);

  if (size > maxBytes) {
    throw new Error(`Text size exceeds limit of ${maxBytes} bytes`);
  }
}

export function handleObjectStorageError(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown object storage error";

  return redactObjectStorageSecrets(message);
}

export function redactObjectStorageSecrets(message: string): string {
  return message
    .replace(SECRET_FIELD_PATTERN, "$1=[REDACTED]")
    .replace(/(AWSAccessKeyId=)([^&\s]+)/gi, "$1[REDACTED]")
    .replace(/(X-Amz-Credential=)([^&\s]+)/gi, "$1[REDACTED]");
}

type InternalS3Config = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

async function sendSignedS3Request(
  config: InternalS3Config,
  params: {
    method: "GET" | "HEAD" | "PUT";
    bucket: string;
    key?: string;
    query?: Record<string, string>;
    body?: string;
    contentType?: string;
    now?: Date;
  },
): Promise<Response> {
  const { url, canonicalUri } = buildS3Url(
    config.endpoint,
    params.bucket,
    params.key,
    config.forcePathStyle,
  );
  const queryEntries = Object.entries(params.query ?? {});
  const canonicalQuery = buildCanonicalQueryString(queryEntries);
  const requestUrl = canonicalQuery
    ? `${url.origin}${canonicalUri}?${canonicalQuery}`
    : `${url.origin}${canonicalUri}`;

  const bodyBytes =
    params.body !== undefined
      ? new TextEncoder().encode(params.body)
      : new Uint8Array(0);
  const payloadHash = sha256Hex(bodyBytes);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());

  const headersToSign: Array<[string, string]> = [
    ["host", url.host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (params.contentType) {
    headersToSign.push(["content-type", params.contentType]);
  }
  headersToSign.sort(([a], [b]) => a.localeCompare(b));

  const canonicalHeaders = headersToSign
    .map(([k, v]) => `${k}:${v.trim()}\n`)
    .join("");
  const signedHeaders = headersToSign.map(([k]) => k).join(";");

  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = deriveSigningKey(
    config.secretAccessKey,
    dateStamp,
    config.region,
    "s3",
  );
  const signature = hmacHex(signingKey, stringToSign);

  const fetchHeaders: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    fetchHeaders["content-type"] = params.contentType;
  }

  const response = await fetch(requestUrl, {
    method: params.method,
    headers: fetchHeaders,
    ...(params.method === "PUT" ? { body: bodyBytes } : {}),
  });

  if (!response.ok) {
    const errorText = params.method === "HEAD" ? "" : await response.text();
    throw new Error(formatS3HttpError(response.status, errorText));
  }

  return response;
}

function createSigV4PresignedUrl(
  config: InternalS3Config,
  params: {
    method: "GET";
    bucket: string;
    key: string;
    expiresIn: number;
    now?: Date | undefined;
  },
): string {
  const { url, canonicalUri } = buildS3Url(
    config.endpoint,
    params.bucket,
    params.key,
    config.forcePathStyle,
  );
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;

  const queryEntries: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(params.expiresIn)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const canonicalQuery = buildCanonicalQueryString(queryEntries);
  const canonicalHeaders = `host:${url.host}\n`;
  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = deriveSigningKey(
    config.secretAccessKey,
    dateStamp,
    config.region,
    "s3",
  );
  const signature = hmacHex(signingKey, stringToSign);

  return `${url.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

function buildS3Url(
  endpoint: string,
  bucket: string,
  key: string | undefined,
  forcePathStyle: boolean,
): { url: URL; canonicalUri: string } {
  const parsed = new URL(endpoint);
  const basePathSegments = parsed.pathname
    .split("/")
    .filter((segment) => segment.length > 0);
  const keySegments = key ? key.split("/").filter(Boolean) : [];

  const isIpOrLocalhost =
    parsed.hostname === "localhost" ||
    IPV4_PATTERN.test(parsed.hostname) ||
    parsed.hostname.includes(":");
  const canUseVirtualHost =
    !forcePathStyle &&
    !isIpOrLocalhost &&
    !(parsed.protocol === "https:" && bucket.includes("."));

  const pathSegments = [...basePathSegments];
  if (canUseVirtualHost) {
    parsed.hostname = `${bucket}.${parsed.hostname}`;
  } else {
    pathSegments.push(bucket);
  }
  pathSegments.push(...keySegments);

  const canonicalUri =
    pathSegments.length > 0
      ? `/${pathSegments.map(encodeRfc3986).join("/")}`
      : "/";

  return { url: parsed, canonicalUri };
}

function buildCanonicalQueryString(entries: Array<[string, string]>): string {
  return entries
    .map(([k, v]): [string, string] => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort(([ka, va], [kb, vb]) =>
      ka === kb ? (va < vb ? -1 : va > vb ? 1 : 0) : ka < kb ? -1 : 1,
    )
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function hmacHex(key: Buffer, data: string): string {
  return createHmac("sha256", key).update(data).digest("hex");
}

function deriveSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service: string,
): Buffer {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, "aws4_request");
}

function parseListObjectsV2Xml(xml: string): ObjectStorageListResult {
  const contents: ObjectStorageListItem[] = [];
  const contentsPattern = /<Contents\b[^>]*>([\s\S]*?)<\/Contents>/g;

  for (const match of xml.matchAll(contentsPattern)) {
    const block = match[1] ?? "";
    const key = extractXmlTag(block, "Key");
    const sizeText = extractXmlTag(block, "Size");
    const lastModifiedText = extractXmlTag(block, "LastModified");
    const eTag = extractXmlTag(block, "ETag");
    const storageClass = extractXmlTag(block, "StorageClass");

    const parsedSize = sizeText !== undefined ? Number(sizeText) : undefined;
    contents.push({
      Key: key,
      Size:
        parsedSize !== undefined && Number.isFinite(parsedSize)
          ? parsedSize
          : undefined,
      LastModified: parseHttpDate(lastModifiedText ?? null),
      ETag: eTag,
      StorageClass: storageClass,
    });
  }

  const isTruncatedText = extractXmlTag(xml, "IsTruncated");
  const nextContinuationToken = extractXmlTag(xml, "NextContinuationToken");

  return {
    Contents: contents,
    IsTruncated: isTruncatedText?.toLowerCase() === "true",
    NextContinuationToken: nextContinuationToken,
  };
}

function extractXmlTag(xml: string, tagName: string): string | undefined {
  const match = new RegExp(
    `<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`,
  ).exec(xml);
  if (!match || match[1] === undefined) {
    return undefined;
  }
  return decodeXmlEntities(match[1]);
}

function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (entity, code: string) => {
      switch (code) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const codePoint = code.startsWith("#x")
            ? Number.parseInt(code.slice(2), 16)
            : Number.parseInt(code.slice(1), 10);
          return Number.isFinite(codePoint)
            ? String.fromCodePoint(codePoint)
            : entity;
        }
      }
    },
  );
}

function formatS3HttpError(status: number, body: string): string {
  const code = extractXmlTag(body, "Code");
  const message = extractXmlTag(body, "Message");
  if (code && message) {
    return `S3 request failed (${status}): ${code}: ${message}`;
  }
  if (code || message) {
    return `S3 request failed (${status}): ${code ?? message}`;
  }
  return `S3 request failed with HTTP ${status}`;
}

function parseHttpDate(value: string | null): Date | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}
