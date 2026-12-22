import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputType, tool } from "../src";

const fetchMock = vi.fn();

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sentRequest() {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, init, body: JSON.parse(init.body as string) };
}

describe("TinyFish Fetch Tool", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts urls and format and maps pages and errors", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        results: [
          {
            url: "https://example.com/a",
            final_url: "https://example.com/a/",
            title: "A",
            text: "# A",
          },
          { url: "https://example.com/b", title: null, text: { k: 1 } },
        ],
        errors: [
          { url: "https://example.com/c", error: "timeout" },
          {
            url: "https://example.com/d",
            error: "page_not_found",
            status: 404,
          },
        ],
      }),
    );

    const result = await tool({
      apiKey: "tf-test",
      urls: [
        "https://example.com/a",
        "https://example.com/b",
        "https://example.com/c",
      ],
      format: "markdown",
    });

    const { url, init, body } = sentRequest();
    expect(url).toBe("https://api.fetch.tinyfish.ai");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "X-API-Key": "tf-test",
      "X-TF-Client-Name": "fastgpt",
      "Content-Type": "application/json",
    });
    expect(body).toEqual({
      urls: [
        "https://example.com/a",
        "https://example.com/b",
        "https://example.com/c",
      ],
      format: "markdown",
      per_url_timeout_ms: 90_000,
    });
    expect(result).toEqual({
      results: [
        {
          url: "https://example.com/a",
          finalUrl: "https://example.com/a/",
          title: "A",
          content: "# A",
        },
        {
          url: "https://example.com/b",
          finalUrl: "https://example.com/b",
          title: "",
          content: '{"k":1}',
        },
      ],
      errors: [
        { url: "https://example.com/c", error: "timeout" },
        { url: "https://example.com/d", error: "page_not_found", status: 404 },
      ],
    });
  });

  it("accepts urls separated by commas or new lines and defaults to markdown", () => {
    const parsed = InputType.parse({
      apiKey: "k",
      urls: "https://a.example, https://b.example\nhttps://c.example",
    });
    expect(parsed.urls).toEqual([
      "https://a.example",
      "https://b.example",
      "https://c.example",
    ]);
    expect(parsed.format).toBe("markdown");
  });

  it("accepts full-width separators and semicolons", () => {
    const parsed = InputType.parse({
      apiKey: "k",
      urls: "https://a.example，https://b.example、https://c.example;https://d.example",
    });
    expect(parsed.urls).toEqual([
      "https://a.example",
      "https://b.example",
      "https://c.example",
      "https://d.example",
    ]);
  });

  it("gives up before the 120 second FastGPT call limit", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockResolvedValue(jsonResponse(200, {}));

    await tool({
      apiKey: "k",
      urls: ["https://example.com"],
      format: "markdown",
    });

    const { body } = sentRequest();
    const clientTimeout = timeout.mock.calls[0][0];
    timeout.mockRestore();
    expect(body.per_url_timeout_ms).toBeLessThan(clientTimeout);
    expect(clientTimeout).toBeLessThan(120_000);
  });

  it("keeps commas that belong to a single url", () => {
    const parsed = InputType.parse({
      apiKey: "k",
      urls: "https://example.com/items?ids=1,2",
    });
    expect(parsed.urls).toEqual(["https://example.com/items?ids=1,2"]);
  });

  it("wraps network errors such as a redirect", async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: new Error("unexpected redirect"),
      }),
    );

    await expect(
      tool({ apiKey: "k", urls: ["https://example.com"], format: "markdown" }),
    ).rejects.toThrow("TinyFish request failed: unexpected redirect");
  });

  it("rejects non-http urls, empty lists and more than ten urls", () => {
    expect(() =>
      InputType.parse({ apiKey: "k", urls: ["file:///etc/passwd"] }),
    ).toThrow();
    expect(() => InputType.parse({ apiKey: "k", urls: [] })).toThrow();
    expect(() =>
      InputType.parse({
        apiKey: "k",
        urls: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`),
      }),
    ).toThrow();
  });

  it("rejects with the API error on an HTTP error", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(402, {
        error: {
          code: "INSUFFICIENT_CREDITS",
          message: "Insufficient credits",
        },
      }),
    );

    await expect(
      tool({
        apiKey: "tf-test",
        urls: ["https://example.com"],
        format: "markdown",
      }),
    ).rejects.toThrow("TinyFish API error 402: Insufficient credits");
  });

  it("returns empty lists when the body has no results or errors", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));

    const result = await tool({
      apiKey: "tf-test",
      urls: ["https://example.com"],
      format: "html",
    });

    expect(result).toEqual({ results: [], errors: [] });
  });
});
