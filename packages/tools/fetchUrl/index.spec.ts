import { describe, expect, it } from "vitest";
import { streamToMarkdown } from "./utils/worker/function";
import { html2md } from "./utils/worker/htmlToMarkdown/utils";

describe("fetchUrl UTF-8 and HTML entity handling", () => {
  it("preserves Chinese characters when parsing HTML with cheerio/slim", async () => {
    const html =
      "<html><head><title>新闻标题</title></head><body><p>你好，阮一峰的网络日志 &amp; &lt;代码&gt;</p></body></html>";
    const result = await streamToMarkdown({
      response: html,
      url: "https://example.com",
      selector: "body",
    });

    expect(result.title).toBe("新闻标题");
    expect(result.content).toBe("你好，阮一峰的网络日志 & <代码>");
    expect(result.content).not.toContain("&#x");
  });

  it("decodes hexadecimal and decimal numeric entities without double-decoding &amp;", () => {
    expect(
      html2md(
        "<p>&#x65b0;&#x95fb; &#20013;&#25991; &quot;测试&quot; &#39;ok&#39; &amp;lt;literal&amp;gt;</p>",
      ),
    ).toBe("新闻 中文 \"测试\" 'ok' &lt;literal&gt;");
  });
});
