# TinyFish 网页搜索与抓取

面向 AI 智能体的网页搜索与页面抓取。搜索返回排序后的结果；抓取可把最多 10 个链接转换为干净的 Markdown 或 HTML。

## API 密钥配置

前往 [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys) 获取 TinyFish API Key，两个工具共用同一个密钥。

## 子工具列表

- `search`（搜索网页）：输入参数包含 `query`（查询词，最多 2000 个字符）、`location`（可选，国家代码，例如 `US`）、`language`（可选，语言代码，例如 `en`）。输出每个结果的 `position`、`url`、`title`、`snippet`，有值时还包含 `siteName` 和 `date`。
- `fetch`（抓取网页）：输入参数包含 `urls`（1 到 10 个 http 或 https 链接，可为列表，或用逗号、换行分隔）、`format`（`markdown` 或 `html`，默认 `markdown`）。输出每个页面的 `url`、`finalUrl`、`title` 和 `content`，以及未能抓取的链接列表 `errors`。单个页面超过 90 秒会列入 `errors`，整次调用最多等待 110 秒。

官方文档参考：[Search](https://docs.tinyfish.ai/tinysearch/api/search)、[Fetch](https://docs.tinyfish.ai/tinyfetch)
