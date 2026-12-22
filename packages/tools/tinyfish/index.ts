import {
  createToolHandler,
  defineInputSchema,
  defineOutputSchema,
  defineToolSet,
} from "@fastgpt-plugin/sdk-factory";
import z from "zod";
import {
  FetchErrorType,
  FetchResultType,
  InputType as fetchInputType,
  OutputType as fetchOutputType,
  tool as fetchTool,
} from "./children/fetch";
import {
  SearchResultType,
  InputType as searchInputType,
  OutputType as searchOutputType,
  tool as searchTool,
} from "./children/search";

const secretSchema = z.object({
  apiKey: z.string().meta({
    title: "TinyFish API Key",
    description: "TinyFish API 密钥",
    "x-i18n": {
      title: { en: "TinyFish API key", "zh-CN": "TinyFish API 密钥" },
      description: {
        en: "API key from agent.tinyfish.ai/api-keys.",
        "zh-CN": "在 agent.tinyfish.ai/api-keys 获取的 API 密钥。",
      },
    },
    isSecret: true,
  }),
});

const searchInputSchema = defineInputSchema({
  query: {
    type: z.string().min(1).max(2000),
    title: { en: "Search query", "zh-CN": "搜索内容" },
    description: {
      en: "Keywords or a question to search the web for, up to 2000 characters.",
      "zh-CN": "要在网页中搜索的关键词或问题，最多 2000 个字符。",
    },
    isToolParam: true,
  },
  location: {
    type: z.string().optional(),
    title: { en: "Country code", "zh-CN": "国家代码" },
    description: {
      en: "Optional country code for geo-targeted results, such as US or DE.",
      "zh-CN": "可选，按国家定向结果的国家代码，例如 US 或 DE。",
    },
    isToolParam: true,
  },
  language: {
    type: z.string().optional(),
    title: { en: "Language code", "zh-CN": "语言代码" },
    description: {
      en: "Optional language code for results, such as en or zh.",
      "zh-CN": "可选，结果的语言代码，例如 en 或 zh。",
    },
    isToolParam: true,
  },
});
const searchOutputSchema = defineOutputSchema({
  results: {
    type: z.array(SearchResultType),
    title: { en: "Search results", "zh-CN": "搜索结果" },
    description: {
      en: "Ranked results with position, URL, title, snippet, site name and date.",
      "zh-CN": "按排名返回的结果，包含排名、链接、标题、摘要、网站名称和日期。",
    },
  },
});
const searchHandler = createToolHandler({
  inputSchema: searchInputSchema,
  outputSchema: searchOutputSchema,
  secretSchema: z.object({}),
  handler: async (input, ctx) => {
    const parsedInput = await searchInputType.parseAsync({
      ...input,
      ...ctx.secrets,
    });
    const output = await searchTool(parsedInput);
    return searchOutputType.parseAsync(output);
  },
});

const fetchInputSchema = defineInputSchema({
  urls: {
    type: z.union([z.string(), z.array(z.string())]),
    title: { en: "URLs", "zh-CN": "网页链接" },
    description: {
      en: "One to ten http or https URLs, as a list or separated by commas or new lines.",
      "zh-CN": "1 到 10 个 http 或 https 链接，可为列表，或用逗号、换行分隔。",
    },
    isToolParam: true,
  },
  format: {
    type: z.enum(["markdown", "html"]).optional(),
    title: { en: "Output format", "zh-CN": "返回格式" },
    description: {
      en: "Format for the page content; defaults to markdown.",
      "zh-CN": "页面内容的返回格式，默认 markdown。",
    },
    isToolParam: true,
  },
});
const fetchOutputSchema = defineOutputSchema({
  results: {
    type: z.array(FetchResultType),
    title: { en: "Pages", "zh-CN": "页面" },
    description: {
      en: "Fetched pages with URL, final URL, title and clean content.",
      "zh-CN": "抓取到的页面，包含链接、最终链接、标题和正文内容。",
    },
  },
  errors: {
    type: z.array(FetchErrorType),
    title: { en: "Errors", "zh-CN": "错误" },
    description: {
      en: "URLs that could not be fetched, with the reason and HTTP status when known.",
      "zh-CN": "未能抓取的链接及原因，已知时附 HTTP 状态码。",
    },
  },
});
const fetchHandler = createToolHandler({
  inputSchema: fetchInputSchema,
  outputSchema: fetchOutputSchema,
  secretSchema: z.object({}),
  handler: async (input, ctx) => {
    const parsedInput = await fetchInputType.parseAsync({
      ...input,
      ...ctx.secrets,
    });
    const output = await fetchTool(parsedInput);
    return fetchOutputType.parseAsync(output);
  },
});

const toolSet = defineToolSet({
  manifest: {
    pluginId: "tinyfish",
    name: {
      en: "TinyFish",
      "zh-CN": "TinyFish",
    },
    description: {
      en: "Web search and page fetch for AI agents: ranked search results, and clean Markdown or HTML from web pages.",
      "zh-CN":
        "面向 AI 智能体的网页搜索与页面抓取：返回排序后的搜索结果，并将网页转换为干净的 Markdown 或 HTML。",
    },
    version: "0.0.1",
    versionDescription: {
      en: "Add TinyFish search and fetch tools",
      "zh-CN": "新增 TinyFish 搜索和抓取工具",
    },
    tags: ["search"],
  },
  secretSchema,
  children: [
    {
      id: "search",
      name: {
        en: "Search the web",
        "zh-CN": "搜索网页",
      },
      description: {
        en: "Search the web and get ranked results with URL, title and snippet.",
        "zh-CN": "搜索网页，返回带链接、标题和摘要的排序结果。",
      },
      handler: searchHandler,
    },
    {
      id: "fetch",
      name: {
        en: "Fetch web pages",
        "zh-CN": "抓取网页",
      },
      description: {
        en: "Fetch up to ten URLs and get each page as clean Markdown or HTML.",
        "zh-CN": "抓取最多 10 个链接，以干净的 Markdown 或 HTML 返回每个页面。",
      },
      handler: fetchHandler,
    },
  ],
});

export default toolSet;
