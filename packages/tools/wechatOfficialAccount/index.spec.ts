import { describe, expect, it } from "vitest";
import { addInlineStyles } from "./children/uploadMarkdownToDraft/src/styles";

describe("wechatOfficialAccount inline styles UTF-8 handling", () => {
  it("preserves Chinese text as UTF-8 while escaping HTML special characters", () => {
    const styled = addInlineStyles(
      "<h1>中文标题</h1><p>内容包含中文 &amp; &lt;标签&gt;</p>",
    );

    expect(styled).toContain("中文标题");
    expect(styled).toContain("内容包含中文 &amp; &lt;标签&gt;");
    expect(styled).not.toContain("&#x");
  });
});
