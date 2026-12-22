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
  return { url: new URL(url), init };
}

describe("TinyFish Search Tool", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the query with key and client headers and maps results", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        results: [
          {
            position: 1,
            site_name: "TinyFish",
            title: "TinyFish",
            snippet: "Web agents",
            url: "https://www.tinyfish.ai/",
            date: "2026-12-01",
          },
          {
            position: 2,
            title: "Docs",
            snippet: "API",
            url: "https://docs.tinyfish.ai/",
          },
          "not-an-object",
        ],
      }),
    );

    const result = await tool({
      apiKey: "tf-test",
      query: "web agent api",
      location: "us",
      language: "EN",
    });

    const { url, init } = sentRequest();
    expect(url.origin).toBe("https://api.search.tinyfish.ai");
    expect(url.searchParams.get("query")).toBe("web agent api");
    expect(url.searchParams.get("location")).toBe("US");
    expect(url.searchParams.get("language")).toBe("en");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({
      "X-API-Key": "tf-test",
      "X-TF-Client-Name": "fastgpt",
    });
    expect(result.results).toEqual([
      {
        position: 1,
        url: "https://www.tinyfish.ai/",
        title: "TinyFish",
        snippet: "Web agents",
        siteName: "TinyFish",
        date: "2026-12-01",
      },
      {
        position: 2,
        url: "https://docs.tinyfish.ai/",
        title: "Docs",
        snippet: "API",
      },
    ]);
  });

  it("omits location and language when they are not set", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { results: [] }));

    await tool({ apiKey: "tf-test", query: "q" });

    const { url } = sentRequest();
    expect(url.searchParams.has("location")).toBe(false);
    expect(url.searchParams.has("language")).toBe(false);
  });

  it("passes a location that is not a two-letter code unchanged", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { results: [] }));

    await tool({ apiKey: "tf-test", query: "q", location: "Vietnam" });

    expect(sentRequest().url.searchParams.get("location")).toBe("Vietnam");
  });

  it("returns an empty list for a missing or malformed results field", async () => {
    for (const body of [{}, { results: null }, { results: "x" }]) {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, body));
      const result = await tool({ apiKey: "tf-test", query: "q" });
      expect(result.results).toEqual([]);
    }
  });

  it("rejects with the API error message on an HTTP error", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(401, {
        error: { code: "UNAUTHORIZED", message: "Invalid API key" },
      }),
    );

    await expect(tool({ apiKey: "bad", query: "q" })).rejects.toThrow(
      "TinyFish API error 401: Invalid API key",
    );
  });

  it("validates the query length", () => {
    expect(() => InputType.parse({ apiKey: "k", query: "   " })).toThrow();
    expect(() =>
      InputType.parse({ apiKey: "k", query: "q".repeat(2001) }),
    ).toThrow();
    expect(InputType.parse({ apiKey: "k", query: " q " }).query).toBe("q");
  });
});
