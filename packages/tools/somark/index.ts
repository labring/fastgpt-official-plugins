import {
  createToolHandler,
  defineInputSchema,
  defineOutputSchema,
  defineToolSet,
} from "@fastgpt-plugin/sdk-factory";
import z from "zod";
import { InputType, OutputType, tool as toolCb } from "./src";
import { SITES } from "./src/client";
import { queryUsage, UsageInputType, UsageOutputType } from "./src/usage";

const secretSchema = z.object({
  // FastGPT shows the values themselves as the choices of the list.
  site: z.enum(SITES).meta({
    title: "SoMark site",
    description: "The SoMark service that receives the files.",
    "x-i18n": {
      title: { en: "SoMark site", "zh-CN": "服务站点" },
      description: {
        en: "Mainland China (somark.cn) and Global (somark.ai): the site of your SoMark account | OXR Free API: no API key, small files only | Private deployment: the address entered below",
        "zh-CN":
          "Mainland China (somark.cn)：国内站；Global (somark.ai)：国外站；OXR Free API：无需 API Key，仅限小文件；Private deployment：私有化部署，使用下方填写的地址。",
      },
    },
    isSecret: false,
  }),
  apiKey: z
    .string()
    .optional()
    .meta({
      title: "API Key",
      description:
        "Required for the SoMark API. Purchase at somark.cn/workbench/purchase in Mainland China or somark.ai/studio/purchase outside Mainland China. Not used by the OXR Free API; optional for a private deployment.",
      "x-i18n": {
        title: {
          en: "API Key (required for somark.cn and somark.ai)",
          "zh-CN": "API Key（国内站、国外站必填）",
        },
        description: {
          en: "Required for the SoMark API. Purchase at https://somark.cn/workbench/purchase (Mainland China) or https://somark.ai/studio/purchase (outside Mainland China). Not used by the OXR Free API; optional for a private deployment.",
          "zh-CN":
            "选择国内站或国外站时必填（以 sk- 开头）。可在 https://somark.cn/workbench/purchase（国内站）或 https://somark.ai/studio/purchase（国外站）购买；OXR Free API 不用填；私有化部署按需填写。",
        },
      },
      isSecret: true,
    }),
  baseUrl: z
    .string()
    .optional()
    .meta({
      title: "Private deployment address",
      description:
        "Only for a private deployment. Ignored for the other sites.",
      "x-i18n": {
        title: {
          en: "Private deployment address (private deployment only)",
          "zh-CN": "私有化部署地址（仅私有化部署填写）",
        },
        description: {
          en: "Only when Private deployment is selected, such as https://your-domain.com/api/v1. Ignored for the other sites.",
          "zh-CN":
            "只有选择 Private deployment（私有化部署）才需要填写，例如 https://your-domain.com/api/v1。选择其他站点时不会使用。",
        },
      },
      isSecret: false,
    }),
  // One key serves both tools, so parsing with a shared key must not show its account to every user.
  allowUsage: z
    .boolean()
    .default(false)
    .optional()
    .meta({
      title: "Allow usage queries",
      description:
        "Lets everyone who can run the usage tool see the balance and all project names of this account.",
      "x-i18n": {
        title: { en: "Allow usage queries", "zh-CN": "允许查询用量" },
        description: {
          en: "Off by default. When on, everyone who can run the usage tool sees the balance and all project names of the account that owns the API key. Parsing works either way. The OXR Free API has no usage to check.",
          "zh-CN":
            "默认关闭，不影响文档解析。开启后，能运行“用量查询”的人都会看到该 API Key 所属账户的余额和全部项目名称。OXR Free API 没有账户，不支持查询。",
        },
      },
      isSecret: false,
    }),
});

// The defaults here are what a new node shows and sends. Keep them equal to those of InputType in src/index.ts.
const inputSchema = defineInputSchema({
  file: {
    type: z.array(z.string()),
    title: { en: "Files", "zh-CN": "文件" },
    description: {
      en: "One or more PDF, image, or Office file URLs to parse, processed in order.",
      "zh-CN":
        "待解析的文件 URL 数组，支持 PDF、图片、Office 格式，可传入一个或多个文件。",
    },
    isToolParam: true,
  },
  outputFormats: {
    type: z
      .array(z.enum(["json", "markdown"]))
      .default(["json", "markdown"])
      .optional(),
    title: { en: "Output formats", "zh-CN": "输出格式" },
    description: {
      en: "Choose JSON and/or Markdown output. Defaults to both formats.",
      "zh-CN":
        "选择解析结果的输出格式，支持 JSON 和 Markdown。默认同时输出两种格式。",
    },
    isToolParam: true,
  },
  imageFormat: {
    type: z.enum(["url", "base64", "none"]).default("url").optional(),
    title: { en: "Image format", "zh-CN": "图片格式" },
    description: {
      en: "Image element format; defaults to URL.",
      "zh-CN": "选择图片元素的返回格式，默认为 URL 格式。",
    },
    isToolParam: true,
  },
  formulaFormat: {
    type: z.enum(["latex", "mathml", "ascii"]).default("latex").optional(),
    title: { en: "Formula format", "zh-CN": "公式格式" },
    description: {
      en: "Formula format; defaults to LaTeX.",
      "zh-CN": "选择公式元素的返回格式，默认为 LaTeX 格式。",
    },
    isToolParam: true,
  },
  tableFormat: {
    type: z.enum(["markdown", "html", "image"]).default("html").optional(),
    title: { en: "Table format", "zh-CN": "表格格式" },
    description: {
      en: "Table format; defaults to HTML.",
      "zh-CN": "选择表格元素的返回格式，默认为 HTML 格式。",
    },
    isToolParam: true,
  },
  chemicalStructureFormat: {
    type: z.enum(["image"]).default("image").optional(),
    title: { en: "Chemical structure format", "zh-CN": "化学结构式格式" },
    description: {
      en: "Chemical structure format; currently only Image is supported.",
      "zh-CN": "选择化学结构式元素的返回格式，目前仅支持 Image 格式。",
    },
    isToolParam: true,
  },
  enableTextCrossPage: {
    type: z.boolean().default(false).optional(),
    title: { en: "Join text across pages", "zh-CN": "文字跨页拼接" },
    description: {
      en: "Merge text spanning multiple pages into continuous paragraphs.",
      "zh-CN": "跨页文字段合并为连续段落。",
    },
    isToolParam: true,
  },
  enableTableCrossPage: {
    type: z.boolean().default(false).optional(),
    title: { en: "Join tables across pages", "zh-CN": "表格跨页拼接" },
    description: {
      en: "Merge tables spanning multiple pages into complete tables.",
      "zh-CN": "跨页表格合并为完整表格。",
    },
    isToolParam: true,
  },
  enableTitleLevelRecognition: {
    type: z.boolean().default(false).optional(),
    title: { en: "Recognize heading levels", "zh-CN": "标题层级识别" },
    description: {
      en: "Recognize the document heading hierarchy.",
      "zh-CN": "识别文档标题层级结构。",
    },
    isToolParam: true,
  },
  enableInlineImage: {
    type: z.boolean().default(false).optional(),
    title: { en: "Return inline images", "zh-CN": "行内图片还原" },
    description: {
      en: "Return images embedded in text paragraphs.",
      "zh-CN": "返回文字段落中的图片。",
    },
    isToolParam: true,
  },
  enableTableImage: {
    type: z.boolean().default(true).optional(),
    title: { en: "Return table images", "zh-CN": "表中图片还原" },
    description: {
      en: "Return images inside table cells.",
      "zh-CN": "返回表格单元格内的图片。",
    },
    isToolParam: true,
  },
  enableImageUnderstanding: {
    type: z.boolean().default(true).optional(),
    title: { en: "Understand images", "zh-CN": "图片理解" },
    description: {
      en: "Generate semantic understanding and structured descriptions of document images.",
      "zh-CN": "对文档内图片进行语义理解和结构化描述。",
    },
    isToolParam: true,
  },
  keepHeaderFooter: {
    type: z.boolean().default(false).optional(),
    title: { en: "Keep headers and footers", "zh-CN": "保留页眉页脚" },
    description: {
      en: "Keep header and footer content in the output.",
      "zh-CN": "开启后保留页眉页脚内容。",
    },
    isToolParam: true,
  },
  enablePageRotate: {
    type: z.boolean().default(false).optional(),
    title: { en: "Page rotation", "zh-CN": "页面方向矫正" },
    description: {
      en: "Turn sideways or upside-down pages upright before parsing. Turn on only when the user asks for it or says pages are not upright. Coordinates still refer to the original page.",
      "zh-CN":
        "解析前先把横置或倒置的页面转正，适合扫描件和拍照文件，仅在用户要求或说明页面方向不对时开启。坐标仍以原页面为准。",
    },
    isToolParam: true,
  },
  // Not for the AI to turn on: the whole result would go into the conversation, several times larger.
  enableWordTracing: {
    type: z.boolean().default(false).optional(),
    title: { en: "Word tracing", "zh-CN": "字符级回溯" },
    description: {
      en: "Add the coordinates of every character (chars) to the JSON. Always returns JSON, several times larger; do not pass that JSON to an AI node.",
      "zh-CN":
        "在 JSON 里返回每个字符的坐标（chars），用于在原文上定位和高亮。开启后总会输出 JSON，且体积增大数倍，请不要把这份 JSON 传给 AI 节点。",
    },
    isToolParam: false,
  },
});

const outputSchema = defineOutputSchema({
  results: {
    type: z
      .array(
        defineOutputSchema({
          markdown: {
            type: z.string().default(""),
            title: { en: "Markdown", "zh-CN": "Markdown 内容" },
            description: {
              en: "Markdown output for this file.",
              "zh-CN": "当前文件的 Markdown 解析结果。",
            },
          },
          json: {
            type: z.record(z.string(), z.any()).default({}),
            title: { en: "JSON content", "zh-CN": "JSON 内容" },
            description: {
              en: "Structured JSON output for this file.",
              "zh-CN": "当前文件的结构化 JSON 解析结果。",
            },
          },
          warning: {
            type: z.string().optional(),
            title: { en: "Warning", "zh-CN": "提示信息" },
            description: {
              en: "What was requested but not done for this file, when present.",
              "zh-CN":
                "当前文件已解析成功，但有请求的功能未生效时的说明（如有）。",
            },
          },
          error: {
            type: z.string().optional(),
            title: { en: "Error", "zh-CN": "错误信息" },
            description: {
              en: "Parsing error for this file, when present.",
              "zh-CN": "当前文件的解析错误（如有）。",
            },
          },
        }),
      )
      .default([]),
    title: { en: "Parsing results", "zh-CN": "解析结果" },
    description: {
      en: "Results in input order, one per file; each includes Markdown and JSON fields.",
      "zh-CN":
        "每个输入文件对应一个结果，按输入顺序返回。每项包含 markdown 和 json 字段。",
    },
  },
});

const usageInputSchema = defineInputSchema({
  projectId: {
    type: z.string().optional(),
    title: { en: "Project ID", "zh-CN": "项目 ID" },
    description: {
      en: "Count only the used pages of this project, such as prj_60. Leave blank to list every project.",
      "zh-CN": "只统计该项目的已用页数，形如 prj_60。留空则列出所有项目。",
    },
    isToolParam: true,
  },
  startDate: {
    type: z.string().optional(),
    title: { en: "Start date", "zh-CN": "开始日期" },
    description: {
      en: "First day to count used pages, in YYYY-MM-DD. Leave blank to count all history.",
      "zh-CN": "已用页数的起始日期，格式为 YYYY-MM-DD。留空则统计全部历史。",
    },
    isToolParam: true,
  },
  endDate: {
    type: z.string().optional(),
    title: { en: "End date", "zh-CN": "结束日期" },
    description: {
      en: "Last day to count used pages, in YYYY-MM-DD. Leave blank to count through today.",
      "zh-CN": "已用页数的截止日期，格式为 YYYY-MM-DD。留空则统计到今天。",
    },
    isToolParam: true,
  },
});

const usageOutputSchema = defineOutputSchema({
  remainingPaidPages: {
    type: z.number(),
    title: { en: "Paid pages remaining", "zh-CN": "剩余付费页数" },
    description: {
      en: "Paid pages remaining on the whole account.",
      "zh-CN": "整个账户的剩余付费页数。",
    },
  },
  remainingFreePagesToday: {
    type: z.number(),
    title: { en: "Free pages remaining today", "zh-CN": "今日剩余免费页数" },
    description: {
      en: "Free pages the whole account can still use today.",
      "zh-CN": "整个账户今日剩余的免费页数。",
    },
  },
  remainingFreePagesThisMonth: {
    type: z.number(),
    title: {
      en: "Free pages remaining this month",
      "zh-CN": "本月剩余免费页数",
    },
    description: {
      en: "Free pages the whole account can still use this month.",
      "zh-CN": "整个账户本月剩余的免费页数。",
    },
  },
  totalPages: {
    type: z.number(),
    title: { en: "Pages used", "zh-CN": "已用页数合计" },
    description: {
      en: "Pages of successful parses in the chosen dates and project, free pages included.",
      "zh-CN": "所选日期和项目内解析成功的页数合计，包含免费页数。",
    },
  },
  projects: {
    type: z.array(
      defineOutputSchema({
        projectId: {
          type: z.string(),
          title: { en: "Project ID", "zh-CN": "项目 ID" },
          description: {
            en: "Project ID. Blank for the pages of deleted or unassigned projects.",
            "zh-CN": "项目 ID。已删除或未归属项目的用量合为一项，此时为空。",
          },
        },
        projectName: {
          type: z.string(),
          title: { en: "Project name", "zh-CN": "项目名称" },
          description: { en: "Project name.", "zh-CN": "项目名称。" },
        },
        totalPages: {
          type: z.number(),
          title: { en: "Pages used", "zh-CN": "已用页数" },
          description: {
            en: "Pages this project used.",
            "zh-CN": "该项目的已用页数。",
          },
        },
      }),
    ),
    title: { en: "Pages used by project", "zh-CN": "各项目已用页数" },
    description: {
      en: "One item per project; only one when a project ID is given.",
      "zh-CN": "每个项目一项；填写项目 ID 时只有一项。",
    },
  },
});

const parseHandler = createToolHandler({
  inputSchema,
  outputSchema,
  secretSchema,
  handler: async (input, ctx) => {
    const parsedInput = await InputType.parseAsync({
      ...input,
      ...ctx.secrets,
    });
    const output = await toolCb(parsedInput);
    return OutputType.parseAsync(output);
  },
});

const usageHandler = createToolHandler({
  inputSchema: usageInputSchema,
  outputSchema: usageOutputSchema,
  secretSchema,
  handler: async ({ projectId, startDate, endDate }, ctx) => {
    // Only these inputs: the switch that allows the query must come from the secrets.
    const parsedInput = await UsageInputType.parseAsync({
      projectId,
      startDate,
      endDate,
      ...ctx.secrets,
    });
    return UsageOutputType.parseAsync(await queryUsage(parsedInput));
  },
});

const toolSet = defineToolSet({
  manifest: {
    pluginId: "SoMark",
    name: {
      en: "SoMark",
      "zh-CN": "SoMark",
    },
    description: {
      en: "Parse PDF, images, Word and PPT into Markdown or JSON, with cross-page merging, image understanding, page rotation and word tracing, and check the pages left on the account. Works with the SoMark API, the OXR Free API or a private deployment.",
      "zh-CN":
        "将 PDF、图片、Word、PPT 解析为 Markdown 或 JSON，支持跨页拼接、图片理解、页面方向矫正、字符级回溯等，并可查询账户用量。可选 SoMark API、OXR Free API 和私有化部署。",
    },
    version: "0.1.0",
    versionDescription: {
      en: "Initial version",
      "zh-CN": "初始版本，包含文档解析和用量查询。",
    },
    tags: ["tools"],
  },
  secretSchema,
  children: [
    {
      id: "parse",
      name: {
        en: "SoMark Document Parser",
        "zh-CN": "SoMark 文档解析",
      },
      description: {
        en: "Parse PDF, images, Word and PPT into Markdown or JSON.",
        "zh-CN": "将 PDF、图片、Word、PPT 解析为 Markdown 或 JSON。",
      },
      handler: parseHandler,
    },
    {
      id: "usage",
      name: { en: "SoMark Usage", "zh-CN": "SoMark 用量查询" },
      description: {
        en: "Remaining pages of a SoMark account and the pages each project used. Consumes no pages. The result names every project of the account, so call it only when the user asks about SoMark balance or usage.",
        "zh-CN":
          "查询 SoMark 账户的剩余页数，以及各项目的已用页数，不消耗页数。结果包含账户下所有项目的名称，仅在用户询问 SoMark 余额或用量时调用。",
      },
      handler: usageHandler,
    },
  ],
});

export default toolSet;
