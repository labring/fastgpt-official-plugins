import { isIPv6 } from "node:net";
import * as cheerio from "cheerio/slim";
import { z } from "zod";
import { serviceRequestMaxContentLength } from "../utils/constants";
import { env } from "../utils/env";
import { streamToMarkdown } from "../utils/worker/function";
import { html2md } from "../utils/worker/htmlToMarkdown/utils";
import { cheerioToHtml } from "../utils/worker/streamToMarkdown";
import { workerExists } from "../utils/worker/utils";

async function fetchHtmlText(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new Error(
      `Request failed with status ${response.status} ${response.statusText}`.trim(),
    );
  }

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > serviceRequestMaxContentLength
    ) {
      return Promise.reject(
        `Content size exceeds ${serviceRequestMaxContentLength} limit`,
      );
    }
  }

  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > serviceRequestMaxContentLength) {
        await reader.cancel().catch(() => {});
        return Promise.reject(
          `Content size exceeds ${serviceRequestMaxContentLength} limit`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder("utf-8").decode(merged);
  if (text.length > serviceRequestMaxContentLength) {
    return Promise.reject(
      `Content size exceeds ${serviceRequestMaxContentLength} limit`,
    );
  }
  return text;
}

export const isInternalAddress = (url: string): boolean => {
  const SERVICE_LOCAL_PORT = `${env.PORT}`;
  const SERVICE_LOCAL_HOST =
    env.HOSTNAME && isIPv6(env.HOSTNAME)
      ? `[${env.HOSTNAME}]:${SERVICE_LOCAL_PORT}`
      : `${env.HOSTNAME || "localhost"}:${SERVICE_LOCAL_PORT}`;

  try {
    const parsedUrl = new URL(url);
    const hostname = parsedUrl.hostname;
    const fullUrl = parsedUrl.toString();

    // Check for localhost and common internal domains
    if (hostname === SERVICE_LOCAL_HOST) {
      return true;
    }

    // Metadata endpoints whitelist
    const metadataEndpoints = [
      // AWS
      "http://169.254.169.254/latest/meta-data/",
      // Azure
      "http://169.254.169.254/metadata/instance?api-version=2021-02-01",
      // GCP
      "http://metadata.google.internal/computeMetadata/v1/",
      // Alibaba Cloud
      "http://100.100.100.200/latest/meta-data/",
      // Tencent Cloud
      "http://metadata.tencentyun.com/latest/meta-data/",
      // Huawei Cloud
      "http://169.254.169.254/latest/meta-data/",
    ];
    if (metadataEndpoints.some((endpoint) => fullUrl.startsWith(endpoint))) {
      return true;
    }

    if (!env.CHECK_INTERNAL_IP) return false;

    // For IP addresses, check if they are internal
    const ipv4Pattern = /^(\d{1,3}\.){3}\d{1,3}$/;
    if (!ipv4Pattern.test(hostname)) {
      return false; // Not an IP address, so it's a domain name - consider it external by default
    }

    // ... existing IP validation code ...
    const parts = hostname.split(".").map(Number);

    if (parts.length !== 4 || parts.some((part) => part < 0 || part > 255)) {
      return false;
    }

    // Only allow public IP ranges
    return (
      parts[0] !== 0 &&
      parts[0] !== 10 &&
      parts[0] !== 127 &&
      !(parts[0] === 169 && parts[1] === 254) &&
      !(parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) &&
      !(parts[0] === 192 && parts[1] === 168) &&
      !(parts[0] >= 224 && parts[0] <= 239) &&
      !(parts[0] >= 240 && parts[0] <= 255) &&
      !(parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) &&
      !(parts[0] === 9 && parts[1] === 0) &&
      !(parts[0] === 11 && parts[1] === 0)
    );
  } catch {
    return false; // If URL parsing fails, reject it as potentially unsafe
  }
};

export const urlsFetchV2 = async ({
  url,
  selector,
}: {
  url: string;
  selector?: string;
}): Promise<{
  title: string;
  content: string;
}> => {
  const isInternal = isInternalAddress(url);
  if (isInternal) {
    return {
      title: "",
      content: "Cannot fetch internal url",
    };
  }

  const htmlText = await fetchHtmlText(url);

  return await streamToMarkdown({
    response: htmlText,
    url,
    selector,
  });
};

export const urlsFetchV1 = async ({
  url,
  selector,
}: {
  url: string;
  selector?: string;
}): Promise<{
  title: string;
  content: string;
}> => {
  const isInternal = isInternalAddress(url);
  if (isInternal) {
    return {
      title: "",
      content: "Cannot fetch internal url",
    };
  }
  const htmlText = await fetchHtmlText(url);

  const $ = cheerio.load(htmlText, {
    xml: {
      xmlMode: false,
      encodeEntities: "utf8",
    },
  });
  const { title, html } = cheerioToHtml({
    fetchUrl: url,
    $: $,
    selector: selector,
  });

  return {
    title,
    content: html2md(html),
  };
};

export const InputType = z.object({
  url: z.string(),
});

export const OutputType = z.object({
  title: z.string().optional(),
  result: z.string(),
});

export async function tool(
  props: z.infer<typeof InputType>,
): Promise<z.infer<typeof OutputType>> {
  const workerRun = workerExists("streamToMarkdown");
  if (!workerRun) {
    const { title, content } = await urlsFetchV1({
      url: props.url,
      selector: "body",
    });

    return {
      title,
      result: content,
    };
  }

  const { title, content } = await urlsFetchV2({
    url: props.url,
    selector: "body",
  });

  return {
    title,
    result: content,
  };
}
