import { afterEach, describe, expect, it, vi } from "vitest";
import toolSet from "../index";

const SAMPLE_ATOM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2301.00001v2</id>
    <updated>2023-01-05T00:00:00Z</updated>
    <published>2023-01-01T00:00:00Z</published>
    <title>  Attention Is All You Need Again  </title>
    <summary>  Line one
    and line two.  </summary>
    <author><name>Alice Smith</name></author>
    <author><name>Bob Jones</name></author>
    <arxiv:primary_category term="cs.CL"/>
    <category term="cs.CL"/>
    <category term="cs.AI"/>
    <arxiv:comment>12 pages</arxiv:comment>
    <arxiv:journal_ref>NeurIPS 2023</arxiv:journal_ref>
    <link href="http://arxiv.org/abs/2301.00001v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2301.00001v2" rel="related" type="application/pdf"/>
  </entry>
</feed>`;

const mockCtx = {
  secrets: {},
  systemVar: {},
  invoke: {},
  streamResponse: vi.fn(),
} as any;

describe("arxiv toolset", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("extracts abstract and metadata using global fetch", async () => {
    const fetchMock = vi.fn(async () => new Response(SAMPLE_ATOM_XML));
    vi.stubGlobal("fetch", fetchMock);

    const abstractResult = await toolSet
      .getToolHandler("abstractExtraction")
      .handler({ arxivId: "arXiv:2301.00001" }, mockCtx);
    expect(abstractResult.abstract).toEqual({
      arxivId: "2301.00001v2",
      title: "Attention Is All You Need Again",
      abstract: "Line one and line two.",
      authors: ["Alice Smith", "Bob Jones"],
      published: "2023-01-01T00:00:00Z",
      link: "http://arxiv.org/abs/2301.00001v2",
    });

    const metadataResult = await toolSet
      .getToolHandler("metadataExtraction")
      .handler({ arxivId: "https://arxiv.org/abs/2301.00001" }, mockCtx);
    expect(metadataResult.metadata?.primaryCategory).toBe("cs.CL");
    expect(metadataResult.metadata?.categories).toEqual(["cs.CL", "cs.AI"]);
    expect(metadataResult.metadata?.version).toBe("2");
    expect(metadataResult.metadata?.links.pdf).toBe(
      "http://arxiv.org/pdf/2301.00001v2",
    );

    const idResult = await toolSet
      .getToolHandler("arxivIDSearch")
      .handler({ arxivId: "2301.00001" }, mockCtx);
    expect(idResult.paper?.arxivId).toBe("2301.00001v2");

    const authorResult = await toolSet
      .getToolHandler("authorSearch")
      .handler({ author: "Alice Smith", maxResults: 3 }, mockCtx);
    expect(authorResult.papers).toHaveLength(1);

    const keywordResult = await toolSet
      .getToolHandler("keywordSearch")
      .handler(
        { keyword: "attention", maxResults: 5, sortBy: "relevance" },
        mockCtx,
      );
    expect(keywordResult.papers).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
