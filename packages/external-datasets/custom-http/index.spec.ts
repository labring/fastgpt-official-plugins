import { afterEach, describe, expect, it, vi } from "vitest";
import {
  searchCustomHttp,
  secretSchema,
  validateCustomHttp,
} from "./src/client";

describe("custom-http external dataset plugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const secrets = secretSchema.parse({
    endpoint: "https://kb.internal.example.com/retrieve",
    authHeaderName: "Authorization",
    authHeaderValue: "Bearer secret-token",
    extraHeadersJson: '{"X-Tenant":"acme"}',
  });

  it("validates endpoint and normalizes chunks while filtering unsafe sourceUrl", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              requestId: "req-1",
              chunks: [
                {
                  id: "c1",
                  content: "Safe content",
                  sourceName: "wiki",
                  sourceUrl: "https://wiki.example.com/doc/1",
                  score: 0.77,
                },
                {
                  id: "c2",
                  content: "XSS url stripped",
                  sourceUrl: "javascript:alert(1)",
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );

    expect((await validateCustomHttp(secrets)).ok).toBe(true);
    const res = await searchCustomHttp(
      { query: "safe", topK: 5, filter: { env: "prod" } },
      secrets,
    );
    expect(res.requestId).toBe("req-1");
    expect(res.chunks).toHaveLength(2);
    expect(res.chunks[0]?.sourceUrl).toBe("https://wiki.example.com/doc/1");
    expect(res.chunks[1]?.sourceUrl).toBeUndefined();
  });

  it("cancels unread response bodies during validation", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: { cancel },
      }),
    );

    const withValidate = secretSchema.parse({
      endpoint: "https://kb.internal.example.com/retrieve",
      validateEndpoint: "https://kb.internal.example.com/health",
    });
    const res = await validateCustomHttp(withValidate);
    expect(res.ok).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
