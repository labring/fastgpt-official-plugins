# tinyfish

Web search and page fetch for AI agents. Search returns ranked results; Fetch turns up to ten URLs into clean Markdown or HTML.

## API key

Get a TinyFish API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys). The same key works for both tools.

## Tools

- `search`: search the web. Inputs: `query` (up to 2000 characters), `location` (optional country code, such as `US`), `language` (optional language code, such as `en`). Returns `position`, `url`, `title`, `snippet`, and `siteName` and `date` when available.
- `fetch`: fetch pages. Inputs: `urls` (1 to 10 http or https URLs, as a list or separated by commas or new lines), `format` (`markdown` or `html`, default `markdown`). Returns `url`, `finalUrl`, `title` and `content` for each page, and an `errors` list for URLs that could not be fetched. A page that takes longer than 90 seconds is listed in `errors`, and the whole call stops after 110 seconds.

Docs: [Search](https://docs.tinyfish.ai/tinysearch/api/search), [Fetch](https://docs.tinyfish.ai/tinyfetch)
