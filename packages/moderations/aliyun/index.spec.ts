import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAcs3SignedHeaders,
  checkText,
  secretSchema,
} from "./src/moderation";

const fetchMock = vi.fn();

const secrets = secretSchema.parse({
  accessKeyId: "test-id",
  accessKeySecret: "test-secret",
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const response = (riskLevel: string, result: object[] = []) =>
  jsonResponse({
    Code: 200,
    RequestId: "request-1",
    Data: { RiskLevel: riskLevel, Result: result },
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Alibaba Cloud TextModerationPlus", () => {
  it.each<[string, string]>([
    ["none", "pass"],
    ["low", "pass"],
    ["medium", "suspected"],
    ["high", "block"],
  ])("maps %s to %s", async (risk, verdict) => {
    fetchMock.mockResolvedValue(response(risk));
    expect(await checkText({ content: "text" }, secrets)).toMatchObject({
      verdict,
      requestId: "request-1",
    });
  });

  it("sends ACS3-signed POST only to the regional endpoint and forwards content, dataId, and STS token", async () => {
    fetchMock.mockResolvedValue(response("none"));
    const withSts = secretSchema.parse({
      accessKeyId: "test-id",
      accessKeySecret: "test-secret",
      securityToken: "sts-token-1",
    });

    await checkText({ content: "hello", dataId: "text-1" }, withSts);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://green-cip.cn-shanghai.aliyuncs.com/");
    expect(init.method).toBe("POST");
    expect(init.signal).toBeDefined();

    const headers = init.headers as Record<string, string>;
    expect(headers.host).toBe("green-cip.cn-shanghai.aliyuncs.com");
    expect(headers["x-acs-action"]).toBe("TextModerationPlus");
    expect(headers["x-acs-version"]).toBe("2022-03-02");
    expect(headers["x-acs-security-token"]).toBe("sts-token-1");
    expect(headers.authorization).toMatch(
      /^ACS3-HMAC-SHA256 Credential=test-id,SignedHeaders=content-type;host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-security-token;x-acs-signature-nonce;x-acs-version,Signature=[0-9a-f]{64}$/,
    );

    const parsedForm = new URLSearchParams(String(init.body));
    expect(parsedForm.get("Service")).toBe("llm_query_moderation");
    expect(parsedForm.get("ServiceParameters")).toBe(
      JSON.stringify({ content: "hello", dataId: "text-1" }),
    );
  });

  it("produces an ACS3-HMAC-SHA256 signature matching Alibaba Cloud OpenAPI v3", () => {
    const body =
      "Service=llm_query_moderation&ServiceParameters=%7B%22content%22%3A%22%E4%BD%A0%E5%A5%BD%20world!%20(test)%20*~%22%2C%22dataId%22%3A%22id-1%22%7D";
    const headers = buildAcs3SignedHeaders({
      host: "green-cip.cn-shanghai.aliyuncs.com",
      body,
      accessKeyId: "test-ak",
      accessKeySecret: "test-sk",
      securityToken: "sts-token-xyz",
      date: "2026-12-25T08:00:00Z",
      nonce: "0123456789abcdef0123456789abcdef",
    });

    expect(headers.authorization).toBe(
      "ACS3-HMAC-SHA256 Credential=test-ak,SignedHeaders=content-type;host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-security-token;x-acs-signature-nonce;x-acs-version,Signature=be10cf97c4f98b3def84b0da8890bf7916c1e8aa130a978ae8ab89259bf00a33",
    );
  });

  it("preserves multiple native labels, zero confidence, custom keywords and positions (PascalCase wire format)", async () => {
    fetchMock.mockResolvedValue(
      response("high", [
        {
          Label: "porn",
          Confidence: 99.2,
          RiskWords: "one,two",
          RiskPositions: [{ RiskWord: "one" }],
          CustomizedHit: [{ KeyWords: "three,two" }],
        },
        { Label: "new_label", Confidence: 0 },
      ]),
    );
    const result = await checkText({ content: "text" }, secrets);
    expect(result.hits).toEqual([
      {
        label: "porn",
        providerLabel: "porn",
        score: 99.2,
        keywords: ["one", "two", "three"],
      },
      { label: "other", providerLabel: "new_label", score: 0, keywords: [] },
    ]);
  });

  it("omits a safe marker and does not invent confidence", async () => {
    fetchMock.mockResolvedValue(
      response("low", [{ Label: "nonLabel" }, { Label: "politics" }]),
    );
    expect((await checkText({ content: "text" }, secrets)).hits).toEqual([
      { label: "politics", providerLabel: "politics", keywords: [] },
    ]);
  });

  it.each([
    undefined,
    { Code: 200 },
    { Code: 200, Data: { RiskLevel: "unknown" } },
    { Code: 403, Message: "private credentials" },
  ])("returns error for missing, invalid or unsuccessful responses", async (body) => {
    fetchMock.mockResolvedValue(jsonResponse(body, 200));
    expect(await checkText({ content: "text" }, secrets)).toMatchObject({
      verdict: "error",
      hits: [],
      errorMessage: expect.any(String),
    });
  });

  it("does not expose exceptions, credentials, or submitted text", async () => {
    fetchMock.mockRejectedValue(new Error("test-secret private user text"));
    const result = await checkText({ content: "private user text" }, secrets);
    expect(result.verdict).toBe("error");
    expect(JSON.stringify(result)).not.toMatch(/test-secret|private user text/);
  });

  it("rejects unsupported regions and missing credentials", () => {
    expect(secretSchema.safeParse({}).success).toBe(false);
    expect(
      secretSchema.safeParse({ ...secrets, regionId: "evil.example" }).success,
    ).toBe(false);
  });
});
