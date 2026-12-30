import { html2md } from "./htmlToMarkdown/utils";
import { cheerioToHtml } from "./streamToMarkdown";

export async function streamToMarkdown({
  response,
  url,
  selector,
}: {
  response: string;
  url: string;
  selector?: string;
}) {
  const cheerio = await import("cheerio/slim");
  const $ = cheerio.load(response, {
    xml: {
      xmlMode: false,
      encodeEntities: "utf8",
    },
  });
  const { title, html } = cheerioToHtml({ fetchUrl: url, $, selector });
  return { title, content: html2md(html) };
}
