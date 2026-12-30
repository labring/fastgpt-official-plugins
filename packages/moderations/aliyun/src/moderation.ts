import { createHash, createHmac, randomBytes } from "node:crypto";
import { defineSecretSchema } from "@fastgpt-plugin/sdk-factory";
import z from "zod";

export const secretSchema = defineSecretSchema({
  accessKeyId: {
    type: z.string().trim().min(1),
    title: { en: "AccessKey ID", "zh-CN": "AccessKey ID" },
    description: {
      en: "Alibaba Cloud RAM AccessKey ID with green:TextModerationPlus permission",
      "zh-CN": "具有 green:TextModerationPlus 权限的阿里云 RAM AccessKey ID",
    },
    isSecret: true,
  },
  accessKeySecret: {
    type: z.string().min(1),
    title: { en: "AccessKey Secret", "zh-CN": "AccessKey Secret" },
    description: {
      en: "Alibaba Cloud RAM AccessKey Secret",
      "zh-CN": "阿里云 RAM AccessKey Secret",
    },
    isSecret: true,
  },
  securityToken: {
    type: z.string().optional(),
    title: { en: "STS Security Token", "zh-CN": "STS 安全令牌" },
    description: {
      en: "Optional temporary STS token",
      "zh-CN": "可选，临时 STS 安全令牌",
    },
    isSecret: true,
  },
  regionId: {
    type: z
      .enum(["cn-shanghai", "cn-beijing", "cn-shenzhen", "ap-southeast-1"])
      .default("cn-shanghai"),
    title: { en: "Region", "zh-CN": "接入地域" },
    description: {
      en: "Alibaba Cloud content safety region (default: cn-shanghai)",
      "zh-CN": "阿里云内容安全接入地域（默认 cn-shanghai）",
    },
    isSecret: false,
  },
  service: {
    type: z.string().trim().min(1).default("llm_query_moderation"),
    title: { en: "Service", "zh-CN": "检测服务 (Service)" },
    description: {
      en: "Use a TextModerationPlus content safety service configured in Alibaba Cloud.",
      "zh-CN":
        "阿里云内容安全增强版 TextModerationPlus 服务编码（如 llm_query_moderation 或 llm_response_moderation）",
    },
    isSecret: false,
  },
});

const responseSchema = z.object({
  code: z.number(),
  requestId: z.string().optional(),
  data: z
    .object({
      riskLevel: z.enum(["none", "low", "medium", "high"]),
      result: z
        .array(
          z.object({
            label: z.string().min(1),
            confidence: z.number().min(0).max(100).optional(),
            riskWords: z.string().optional(),
            riskPositions: z
              .array(z.object({ riskWord: z.string().optional() }))
              .optional(),
            customizedHit: z
              .array(z.object({ keyWords: z.string().optional() }))
              .optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

const labels = {
  porn: "porn",
  sexual: "porn",
  politics: "politics",
  terrorism: "terror",
  contraband: "contraband",
  drug: "contraband",
  weapons: "contraband",
  abuse: "abuse",
  insult: "abuse",
  hate: "hate",
  ad: "ad",
  advertisement: "ad",
  spam: "ad",
  privacy: "privacy",
  violence: "violence",
  "self-harm": "self-harm",
  flood: "flood",
} as const;

const ACS3_ALGORITHM = "ACS3-HMAC-SHA256";
const ACTION = "TextModerationPlus";
const API_VERSION = "2022-03-02";
const REQUEST_TIMEOUT_MS = 10_000;

function sha256Hex(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

function hmacSha256Hex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data, "utf8").digest("hex");
}

function encodeFormBody(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map(
      (key) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(params[key] ?? "")}`,
    )
    .join("&");
}

export function buildAcs3SignedHeaders(options: {
  host: string;
  body: string;
  accessKeyId: string;
  accessKeySecret: string;
  securityToken?: string | undefined;
  date?: string;
  nonce?: string;
}): Record<string, string> {
  const payloadHash = sha256Hex(options.body);
  const date =
    options.date ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const nonce = options.nonce ?? randomBytes(16).toString("hex");

  const headers: Record<string, string> = {
    host: options.host,
    accept: "application/json",
    "content-type": "application/x-www-form-urlencoded",
    "x-acs-action": ACTION,
    "x-acs-version": API_VERSION,
    "x-acs-date": date,
    "x-acs-signature-nonce": nonce,
    "x-acs-content-sha256": payloadHash,
    ...(options.securityToken
      ? { "x-acs-security-token": options.securityToken }
      : {}),
  };

  const signedEntries = Object.entries(headers)
    .map(([key, value]) => [key.toLowerCase(), value.trim()] as const)
    .filter(
      ([key]) =>
        key === "host" || key === "content-type" || key.startsWith("x-acs-"),
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalHeaders = signedEntries
    .map(([key, value]) => `${key}:${value}\n`)
    .join("");
  const signedHeaders = signedEntries.map(([key]) => key).join(";");
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const stringToSign = `${ACS3_ALGORITHM}\n${sha256Hex(canonicalRequest)}`;
  const signature = hmacSha256Hex(options.accessKeySecret, stringToSign);

  headers.authorization = `${ACS3_ALGORITHM} Credential=${options.accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;
  return headers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Alibaba Cloud OpenAPI returns PascalCase JSON fields on the wire (e.g. `Code`, `Data`, `RiskLevel`),
 * whereas tests or wrappers may supply camelCase. Normalize both shapes before Zod validation.
 */
function normalizeResponseBody(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;

  const rawData = raw.data ?? raw.Data;
  const normalizedData = isRecord(rawData)
    ? {
        riskLevel: rawData.riskLevel ?? rawData.RiskLevel,
        result: Array.isArray(rawData.result ?? rawData.Result)
          ? ((rawData.result ?? rawData.Result) as unknown[]).map((item) => {
              if (!isRecord(item)) return item;
              const rawPositions = item.riskPositions ?? item.RiskPositions;
              const rawCustom = item.customizedHit ?? item.CustomizedHit;
              return {
                label: item.label ?? item.Label,
                confidence: item.confidence ?? item.Confidence,
                riskWords: item.riskWords ?? item.RiskWords,
                ...(Array.isArray(rawPositions)
                  ? {
                      riskPositions: rawPositions.map((pos) =>
                        isRecord(pos)
                          ? { riskWord: pos.riskWord ?? pos.RiskWord }
                          : pos,
                      ),
                    }
                  : {}),
                ...(Array.isArray(rawCustom)
                  ? {
                      customizedHit: rawCustom.map((hit) =>
                        isRecord(hit)
                          ? { keyWords: hit.keyWords ?? hit.KeyWords }
                          : hit,
                      ),
                    }
                  : {}),
              };
            })
          : (rawData.result ?? rawData.Result),
      }
    : rawData;

  return {
    code: raw.code ?? raw.Code,
    requestId: raw.requestId ?? raw.RequestId,
    ...(normalizedData !== undefined ? { data: normalizedData } : {}),
  };
}

/** Review one complete text with Alibaba Cloud; failures never become a pass verdict. */
export async function checkText(
  input: { content: string; dataId?: string | undefined },
  secrets: z.output<typeof secretSchema>,
) {
  const error = (errorMessage: string, requestId?: string) => ({
    verdict: "error" as const,
    hits: [],
    errorMessage,
    ...(requestId ? { requestId } : {}),
  });
  try {
    const host = `green-cip.${secrets.regionId}.aliyuncs.com`;
    const body = encodeFormBody({
      Service: secrets.service,
      ServiceParameters: JSON.stringify({
        content: input.content,
        ...(input.dataId ? { dataId: input.dataId } : {}),
      }),
    });
    const headers = buildAcs3SignedHeaders({
      host,
      body,
      accessKeyId: secrets.accessKeyId,
      accessKeySecret: secrets.accessKeySecret,
      securityToken: secrets.securityToken,
    });

    const response = await fetch(`https://${host}/`, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const rawBody = await response.json().catch(() => undefined);
    // Validate the actual response rather than trusting upstream fields blindly.
    const parsed = responseSchema.safeParse(normalizeResponseBody(rawBody));
    if (!parsed.success)
      return error("Alibaba Cloud returned an invalid moderation response.");
    const { code, data, requestId } = parsed.data;
    if (response.status !== 200 || code !== 200) {
      return error(
        `Alibaba Cloud moderation failed (code ${code}).`,
        requestId,
      );
    }
    if (!data)
      return error("Alibaba Cloud returned no moderation data.", requestId);
    const verdicts = {
      none: "pass",
      low: "pass",
      medium: "suspected",
      high: "block",
    } as const;
    const hits = (data.result ?? [])
      .filter((item) => item.label !== "nonLabel" && item.label !== "normal")
      .map((item) => {
        const category = item.label.split("_")[0] ?? item.label;
        const label: (typeof labels)[keyof typeof labels] | "other" =
          Object.hasOwn(labels, category)
            ? labels[category as keyof typeof labels]
            : "other";
        const keywords = [
          ...new Set(
            [
              ...(item.riskWords?.split(",") ?? []),
              ...(item.riskPositions?.flatMap((position) =>
                position.riskWord ? [position.riskWord] : [],
              ) ?? []),
              ...(item.customizedHit?.flatMap(
                (hit) => hit.keyWords?.split(",") ?? [],
              ) ?? []),
            ]
              .map((word) => word.trim())
              .filter(Boolean),
          ),
        ];
        return {
          label,
          providerLabel: item.label,
          keywords,
          ...(item.confidence !== undefined ? { score: item.confidence } : {}),
        };
      });
    return {
      verdict: verdicts[data.riskLevel],
      hits,
      ...(requestId ? { requestId } : {}),
    };
  } catch {
    // Exceptions may contain credentials, request bodies, or echoed content.
    return error(
      "Alibaba Cloud moderation request failed. Check credentials, service availability, and network connectivity.",
    );
  }
}
