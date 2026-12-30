import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import plugin from "../index";
import { type InputProps, InputType, tool } from "../src";
import {
  addressOf,
  OXR_BASE_URL,
  pdfPageCount,
  resolveEndpoint,
  SITES,
} from "../src/client";

vi.mock("../utils/delay", () => ({
  delay: vi.fn(() => Promise.resolve()),
}));

const CN_SITE = "Mainland China (somark.cn)";
const GLOBAL_SITE = "Global (somark.ai)";
const OXR_SITE = "OXR Free API";
const PRIVATE_SITE = "Private deployment";
const CN_BASE_URL = "https://somark.cn/api/v1";
const SELF_HOST_BASE_URL = "https://somark.internal/api/v1";
const SAMPLE_FILE_URL = "https://example.test/sample.pdf";

type Call = { url: string; init: RequestInit | undefined };
type Reply = () => Response | Promise<Response>;

let calls: Call[] = [];
let replies: Reply[] = [];
const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
  calls.push({ url: String(url), init });
  const reply = replies.shift();
  if (!reply) throw new Error(`unexpected fetch: ${String(url)}`);
  return reply();
});

function json(body: unknown, status = 200): Reply {
  return () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
}

function text(body: string, status: number): Reply {
  return () => new Response(body, { status });
}

function networkError(): Reply {
  return () => {
    throw new TypeError("fetch failed");
  };
}

function fileOk(body: BodyInit = "file-content"): Reply {
  return () =>
    new Response(body, {
      status: 200,
      headers: { "Content-Type": "application/octet-stream" },
    });
}

const submitOk = (taskId = "task-123") =>
  json({ code: 0, message: "ok", data: { task_id: taskId } });
const checkSuccess = (
  outputs: { markdown?: string; json?: Record<string, unknown> } = {},
  status = "SUCCESS",
) => json({ code: 0, message: "ok", data: { status, result: { outputs } } });
const checkStatus = (status: string, extra: Record<string, unknown> = {}) =>
  json({ code: 0, message: "ok", data: { status, ...extra } });

function queue(...items: Reply[]) {
  replies.push(...items);
}

function apiCalls(): Call[] {
  return calls.filter((call) => call.init?.method === "POST");
}

function formOf(call: Call | undefined): Record<string, unknown[]> {
  const entries: Record<string, unknown[]> = {};
  const form = call?.init?.body as FormData;
  for (const [key, value] of form.entries()) {
    entries[key] ??= [];
    entries[key].push(value);
  }
  return entries;
}

function headerOf(call: Call | undefined, name: string): string | undefined {
  return (call?.init?.headers as Record<string, string> | undefined)?.[name];
}

function createInput(overrides: Partial<InputProps> = {}): InputProps {
  return {
    apiKey: "sk-test-api-key",
    site: CN_SITE,
    baseUrl: "",
    file: [SAMPLE_FILE_URL],
    outputFormats: ["json", "markdown"],
    imageFormat: "url",
    formulaFormat: "latex",
    tableFormat: "html",
    chemicalStructureFormat: "image",
    enableTextCrossPage: false,
    enableTableCrossPage: false,
    enableTitleLevelRecognition: false,
    enableInlineImage: true,
    enableTableImage: true,
    enableImageUnderstanding: true,
    keepHeaderFooter: false,
    enablePageRotate: false,
    enableWordTracing: false,
    ...overrides,
  };
}

function pdfWithPages(count: number): string {
  return [
    "%PDF-1.4",
    "1 0 obj",
    "<< /Type /Catalog /Pages 2 0 R >>",
    "endobj",
    "2 0 obj",
    `<< /Type /Pages /Kids [] /Count ${count} >>`,
    "endobj",
    "%%EOF",
  ].join("\n");
}

describe("parse tool", () => {
  beforeEach(() => {
    calls = [];
    replies = [];
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("submits with one credential and an Idempotency-Key, polls, and maps outputs", async () => {
    queue(
      fileOk(),
      submitOk("task-abc"),
      checkSuccess({ markdown: "# Parsed", json: { pages: 1 } }),
    );

    const result = await tool(
      createInput({
        enableTextCrossPage: true,
        enableTableCrossPage: true,
        enableTitleLevelRecognition: true,
        enableInlineImage: false,
        enableTableImage: false,
        enableImageUnderstanding: false,
        keepHeaderFooter: true,
      }),
    );

    expect(result).toEqual({
      results: [{ markdown: "# Parsed", json: { pages: 1 } }],
    });
    expect(calls[0]?.url).toBe(SAMPLE_FILE_URL);
    const [submit, check] = apiCalls();
    expect(submit?.url).toBe(`${CN_BASE_URL}/parse/async`);
    expect(check?.url).toBe(`${CN_BASE_URL}/parse/async_check`);
    expect(headerOf(submit, "Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(headerOf(check, "Idempotency-Key")).toBeUndefined();

    const form = formOf(submit);
    expect((form.file?.[0] as File).name).toBe("sample.pdf");
    expect(form.api_key).toEqual(["sk-test-api-key"]);
    expect(form.output_formats).toEqual(["json", "markdown"]);
    expect(JSON.parse(form.element_formats?.[0] as string)).toEqual({
      image: "url",
      formula: "latex",
      table: "html",
      cs: "image",
    });
    expect(JSON.parse(form.feature_config?.[0] as string)).toEqual({
      enable_text_cross_page: true,
      enable_table_cross_page: true,
      enable_title_level_recognition: true,
      enable_inline_image: false,
      enable_table_image: false,
      enable_image_understanding: false,
      keep_header_footer: true,
      enable_page_rotate: false,
    });
    expect(formOf(check)).toEqual({
      api_key: ["sk-test-api-key"],
      task_id: ["task-abc"],
    });
  });

  test("accepts an API key that does not start with sk-", async () => {
    queue(fileOk(), submitOk(), checkSuccess({ markdown: "ok" }));

    await tool(createInput({ apiKey: "plain-token" }));

    expect(formOf(apiCalls()[0]).api_key).toEqual(["plain-token"]);
  });

  test("sends no api_key field to a private deployment without a key", async () => {
    queue(fileOk(), submitOk(), checkSuccess({ markdown: "ok" }));

    await tool(
      createInput({
        site: PRIVATE_SITE,
        baseUrl: `${SELF_HOST_BASE_URL}/`,
        apiKey: "  ",
      }),
    );

    const [submit, check] = apiCalls();
    expect(submit?.url).toBe(`${SELF_HOST_BASE_URL}/parse/async`);
    expect(formOf(submit).api_key).toBeUndefined();
    expect(formOf(check).api_key).toBeUndefined();
  });

  test("validates the address and the key before any request", async () => {
    const typed = (baseUrl: string, apiKey = "sk-x") =>
      tool(createInput({ site: PRIVATE_SITE, baseUrl, apiKey }));

    await expect(tool(createInput({ site: "" }))).rejects.toThrow(
      "Choose a SoMark site",
    );
    await expect(tool(createInput({ apiKey: "" }))).rejects.toThrow(
      /API Key is required/,
    );
    await expect(typed("")).rejects.toThrow("private deployment address");
    await expect(typed("somark.tech/api/v1")).rejects.toThrow(
      "Service address must start with http:// or https://",
    );
    await expect(typed("http://somark.cn/api/v1")).rejects.toThrow(
      /must use https/,
    );
    await expect(typed("https://www.somark.ai/api/v1", "")).rejects.toThrow(
      /API Key is required/,
    );
    await expect(typed("https://somark.internal/api/v1?x=1")).rejects.toThrow(
      /must not contain/,
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("OXR Free API: never sends the key, and parses an allowed file", async () => {
    queue(
      fileOk(pdfWithPages(3)),
      submitOk(),
      checkSuccess({ markdown: "free" }),
    );

    const result = await tool(
      createInput({
        site: PRIVATE_SITE,
        baseUrl: "https://free-oxr.somark.cn/api/v1/",
        apiKey: "sk-x",
      }),
    );

    expect(result.results[0]?.markdown).toBe("free");
    const [submit, check] = apiCalls();
    expect(submit?.url).toBe(`${OXR_BASE_URL}/parse/async`);
    expect(formOf(submit).api_key).toBeUndefined();
    expect(formOf(check).api_key).toBeUndefined();
  });

  test("OXR Free API: refuses files over its limits before upload", async () => {
    const input = createInput({ site: OXR_SITE, apiKey: "" });

    queue(fileOk(pdfWithPages(21)));
    await expect(tool(input)).rejects.toThrow(/this PDF has 21/);

    queue(fileOk("docx"));
    await expect(
      tool({ ...input, file: ["https://example.test/report.docx"] }),
    ).rejects.toThrow(/does not take \.docx/);

    queue(fileOk(new Uint8Array(10 * 1024 * 1024 + 1)));
    await expect(
      tool({ ...input, file: ["https://example.test/scan.png"] }),
    ).rejects.toThrow(/up to 10 MB/);

    queue(fileOk("%PDF-1.4 no page tree"));
    await expect(tool(input)).rejects.toThrow(/could not be read/);

    expect(apiCalls()).toHaveLength(0);
  });

  test.each([
    [
      "rate limit 1101",
      json({ code: 1101, message: "rate limited", data: null }),
    ],
    ["concurrency 1124", json({ code: 1124, message: "busy", data: null })],
    ["HTTP 429", json({ code: 429, message: "too many" }, 429)],
    ["HTTP 503", text("<html>unavailable</html>", 503)],
    ["a network failure", networkError()],
  ])("resends the submission after %s with the same Idempotency-Key", async (_, failure) => {
    queue(
      fileOk(),
      failure,
      submitOk("task-retry"),
      checkSuccess({ markdown: "after" }),
    );

    const result = await tool(createInput());

    expect(result.results[0]?.markdown).toBe("after");
    const [first, second] = apiCalls();
    expect(first?.url).toBe(`${CN_BASE_URL}/parse/async`);
    expect(second?.url).toBe(`${CN_BASE_URL}/parse/async`);
    expect(headerOf(first, "Idempotency-Key")).toBe(
      headerOf(second, "Idempotency-Key"),
    );
  });

  test("an HTTP refusal keeps its reason instead of reporting a connection failure", async () => {
    queue(
      fileOk(),
      json(
        {
          code: 401,
          message: "unauthorized",
          data: { reason: "key_without_project" },
        },
        401,
      ),
    );

    const error = await tool(createInput()).catch((err: Error) => err);

    expect(error.message).toMatch(/HTTP 401/);
    expect(error.message).toMatch(/not bound to a project/);
    expect(error.message).not.toMatch(/Failed to connect|Connection to/);
    expect(apiCalls()).toHaveLength(1);
  });

  test.each([
    301, 302, 307, 308,
  ])("a redirect (HTTP %i) is neither followed nor resent", async (status) => {
    queue(
      fileOk(),
      () =>
        new Response(null, {
          status,
          headers: { Location: "https://other.example/parse/async" },
        }),
    );

    const error = await tool(createInput()).catch((err: Error) => err);

    expect((error as Error).message).toMatch(
      /somark\.cn answered with a redirect/,
    );
    expect((error as Error).message).not.toContain("sk-test-api-key");
    expect(apiCalls()).toHaveLength(1);
    expect(apiCalls()[0]?.init?.redirect).toBe("manual");
  });

  test("a download that takes too long says so, whether before or during the body", async () => {
    const timeout = () => {
      throw new DOMException("timed out", "TimeoutError");
    };
    queue(timeout);
    await expect(tool(createInput())).rejects.toThrow(/longer than 120s/);

    queue(
      () =>
        new Response(
          new ReadableStream({
            pull: (controller) =>
              controller.error(new DOMException("timed out", "TimeoutError")),
          }),
        ),
    );
    await expect(tool(createInput())).rejects.toThrow(/longer than 120s/);

    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
    expect(apiCalls()).toHaveLength(0);
  });

  test("an API error code is not resent and carries a hint", async () => {
    queue(fileOk(), json({ code: 1107, message: "无效的API密钥", data: "" }));

    await expect(tool(createInput())).rejects.toThrow(
      /SoMark API error \(code=1107\): 无效的API密钥 — Invalid or missing API key/,
    );
    expect(apiCalls()).toHaveLength(1);
  });

  test("polls lower-case statuses, and a success without its result yet", async () => {
    queue(
      fileOk(),
      submitOk(),
      checkStatus("queuing"),
      checkStatus("processing"),
      checkStatus("success"),
      checkSuccess({ markdown: "eventually" }, "success"),
    );

    const result = await tool(createInput());

    expect(result.results[0]?.markdown).toBe("eventually");
    expect(apiCalls()).toHaveLength(5);
  });

  test("tolerates up to five failed status checks in a row", async () => {
    queue(
      fileOk(),
      submitOk(),
      networkError(),
      text("bad gateway", 502),
      checkStatus("processing"),
      networkError(),
      checkSuccess({ markdown: "ok" }),
    );
    await expect(tool(createInput())).resolves.toEqual({
      results: [{ markdown: "ok", json: {} }],
    });

    queue(fileOk(), submitOk(), ...Array.from({ length: 6 }, networkError));
    await expect(tool(createInput())).rejects.toThrow(
      /gave up after 6 failed status checks in a row/,
    );
  });

  test("reports why a task failed", async () => {
    queue(
      fileOk(),
      submitOk(),
      checkStatus("FAILED", { error_message: "parse error" }),
    );

    await expect(tool(createInput())).rejects.toThrow(
      /SoMark task failed: parse error/,
    );
  });

  test("uses the filename query before the URL path", async () => {
    queue(fileOk(), submitOk(), checkSuccess({ markdown: "ok" }));

    await tool(
      createInput({
        file: [
          "http://localhost:3001/api/system/file/download/token?filename=%E4%B8%AA%E4%BA%BA%E7%9F%A5%E8%AF%86%E5%BA%93.pdf",
        ],
      }),
    );

    expect((formOf(apiCalls()[0]).file?.[0] as File).name).toBe(
      "个人知识库.pdf",
    );
  });

  test.each([
    [`inline; filename="tex-2.pdf"; filename*=UTF-8''tex-2.pdf`, "tex-2.pdf"],
    [
      `inline; filename="____.png"; filename*=UTF-8''%E6%97%8B%E8%BD%AC.png`,
      "旋转.png",
    ],
    ['attachment; filename="scan.png"', "scan.png"],
    [`inline; filename="ok.pdf"; filename*=UTF-8''%E6%97`, "ok.pdf"],
    // A header name without an extension says nothing about the type.
    ['attachment; filename="download"', "AbCdEf123456_-xy.t1x2y3.QwErTyUiOp"],
  ])("takes the name of a signed link from the header %s", async (header, name) => {
    queue(
      () =>
        new Response("file-content", {
          headers: { "Content-Disposition": header },
        }),
      submitOk(),
      checkSuccess({ markdown: "ok" }),
    );

    await tool(
      createInput({
        file: [
          "http://localhost:3000/api/system/file/d/AbCdEf123456_-xy.t1x2y3.QwErTyUiOp",
        ],
      }),
    );

    expect((formOf(apiCalls()[0]).file?.[0] as File).name).toBe(name);
  });

  test("the chosen site decides the address, whatever address is left over", async () => {
    queue(fileOk(), submitOk(), checkSuccess({ markdown: "ok" }));
    await tool(createInput({ site: GLOBAL_SITE, baseUrl: SELF_HOST_BASE_URL }));
    expect(apiCalls()[0]?.url).toBe("https://somark.ai/api/v1/parse/async");
  });

  test("OXR Free API chosen from the list sends no key", async () => {
    queue(
      fileOk(pdfWithPages(1)),
      submitOk(),
      checkSuccess({ markdown: "ok" }),
    );
    await tool(createInput({ site: OXR_SITE }));
    expect(apiCalls()[0]?.url).toBe(`${OXR_BASE_URL}/parse/async`);
    expect(formOf(apiCalls()[0]).api_key).toBeUndefined();
  });

  test("returns only the selected output formats", async () => {
    queue(
      fileOk(),
      submitOk(),
      checkSuccess({ markdown: "ignored", json: { kept: true } }),
    );
    await expect(
      tool(createInput({ outputFormats: ["json"] })),
    ).resolves.toEqual({
      results: [{ markdown: "", json: { kept: true } }],
    });

    queue(
      fileOk(),
      submitOk(),
      checkSuccess({ markdown: "kept", json: { ignored: true } }),
    );
    await expect(
      tool(createInput({ outputFormats: ["markdown"] })),
    ).resolves.toEqual({
      results: [{ markdown: "kept", json: {} }],
    });
  });

  test.each([
    ["official, both off", CN_SITE, {}, { enable_page_rotate: false }],
    [
      "official, both on",
      CN_SITE,
      { enablePageRotate: true, enableWordTracing: true },
      { enable_page_rotate: true, enable_word_tracing: true },
    ],
    // An old private deployment may refuse a key it does not know.
    ["private deployment, both off", PRIVATE_SITE, {}, {}],
    [
      "private deployment, rotation on",
      PRIVATE_SITE,
      { enablePageRotate: true },
      { enable_page_rotate: true },
    ],
  ] as const)("sends the page rotation and word tracing switches: %s", async (_label, site, overrides, expected) => {
    queue(fileOk(), submitOk(), checkSuccess({ json: { pages: [] } }));
    await tool(
      createInput({ site, baseUrl: SELF_HOST_BASE_URL, ...overrides }),
    );
    const sent = JSON.parse(
      String(formOf(apiCalls()[0]).feature_config?.[0]),
    ) as Record<string, unknown>;
    const { enable_page_rotate, enable_word_tracing } = sent;
    expect(
      JSON.parse(JSON.stringify({ enable_page_rotate, enable_word_tracing })),
    ).toEqual(expected);
  });

  test("word tracing always returns JSON, with the character boxes", async () => {
    const traced = {
      pages: [
        {
          blocks: [{ content: "hi", chars: [[0, 1, 1, 2, 3, 4]] }],
        },
      ],
    };
    queue(fileOk(), submitOk(), checkSuccess({ markdown: "hi", json: traced }));
    const { results } = await tool(
      createInput({ outputFormats: ["markdown"], enableWordTracing: true }),
    );
    expect(formOf(apiCalls()[0]).output_formats).toEqual(["markdown", "json"]);
    expect(results).toEqual([{ markdown: "hi", json: traced }]);
  });

  test("a result without character boxes succeeds with a warning", async () => {
    queue(
      fileOk(),
      submitOk(),
      checkSuccess({
        markdown: "hi",
        json: { pages: [{ blocks: [{ content: "hi" }] }] },
      }),
    );
    const { results } = await tool(createInput({ enableWordTracing: true }));
    expect(results[0]?.markdown).toBe("hi");
    expect(results[0]?.warning).toMatch(/no character boxes/);
    expect(results[0]?.error).toBeUndefined();
  });

  test("the OXR Free API warns that it ignores the switches", async () => {
    queue(fileOk(pdfWithPages(1)), submitOk(), checkSuccess({ json: {} }));
    const { results } = await tool(
      createInput({ site: OXR_SITE, enablePageRotate: true }),
    );
    expect(results[0]?.warning).toMatch(/OXR Free API ignores/);
  });

  test("parses every file and reports the ones that failed", async () => {
    queue(
      fileOk(),
      submitOk(),
      checkSuccess({ markdown: "A" }),
      text("missing", 404),
      fileOk(),
      submitOk(),
      checkSuccess({ markdown: "C" }),
    );

    await expect(
      tool(
        createInput({
          file: [
            "https://example.test/a.pdf",
            "https://example.test/missing.pdf",
            "https://example.test/c.pdf",
          ],
        }),
      ),
    ).rejects.toThrow(
      /1 of 3 file\(s\) failed to parse: \[1\] Failed to download file \(HTTP 404/,
    );
    expect(apiCalls()).toHaveLength(4);
  });
});

describe("toolset", () => {
  test("has a parse and a usage tool", () => {
    expect(plugin.getUserToolManifest()).toMatchObject({ pluginId: "SoMark" });
    expect(plugin.getChildManifests().map(({ id }) => id)).toEqual([
      "parse",
      "usage",
    ]);
  });

  test("usage queries are off until someone turns them on", () => {
    const secretSchema = plugin.getToolHandler("parse")?.secretSchema;
    expect(secretSchema?.parse({ site: CN_SITE })).toEqual({
      site: CN_SITE,
      allowUsage: false,
    });
  });

  test("the site list has no Chinese names, as FastGPT shows them untranslated", () => {
    expect(SITES).toHaveLength(4);
    for (const site of SITES) expect(site).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe("InputType", () => {
  const required = { file: [SAMPLE_FILE_URL] };

  test("an empty or missing list of output formats means both", () => {
    expect(InputType.parse(required).outputFormats).toEqual([
      "json",
      "markdown",
    ]);
    expect(
      InputType.parse({ ...required, outputFormats: [] }).outputFormats,
    ).toEqual(["json", "markdown"]);
    expect(
      InputType.parse({ ...required, outputFormats: ["markdown"] })
        .outputFormats,
    ).toEqual(["markdown"]);
  });

  test("the node form shows the defaults the tool uses", () => {
    // Parsing fills in the defaults of the form, as a new node does.
    const shown = plugin.getToolHandler("parse")?.inputSchema.parse(required);
    expect(shown).toBeDefined();
    expect({ ...shown, site: "", baseUrl: "", apiKey: "" }).toEqual(
      InputType.parse(required),
    );
  });
});

describe("addressOf", () => {
  test("maps the list to addresses", () => {
    expect(addressOf(CN_SITE, "")).toBe(CN_BASE_URL);
    expect(addressOf(GLOBAL_SITE, "")).toBe("https://somark.ai/api/v1");
    expect(addressOf(OXR_SITE, "")).toBe(OXR_BASE_URL);
    expect(addressOf(PRIVATE_SITE, SELF_HOST_BASE_URL)).toBe(
      SELF_HOST_BASE_URL,
    );
  });

  test("says what is missing", () => {
    expect(() => addressOf("", "")).toThrow(/请在工具密钥配置里选择服务站点/);
    expect(() => addressOf(PRIVATE_SITE, "")).toThrow(/填写私有化部署地址/);
    expect(() => addressOf("SIT", "")).toThrow(/Unknown SoMark site/);
  });
});

describe("resolveEndpoint", () => {
  test("the address decides the tier", () => {
    expect(resolveEndpoint("https://somark.ai/api/v1", "k")).toEqual({
      tier: "official",
      baseURL: "https://somark.ai/api/v1",
      apiKey: "k",
    });
    expect(resolveEndpoint("https://free-oxr.somark.cn/api/v1", "k")).toEqual({
      tier: "oxr",
      baseURL: OXR_BASE_URL,
    });
    expect(resolveEndpoint("http://10.0.0.8:8080/api/v1", "")).toEqual({
      tier: "private",
      baseURL: "http://10.0.0.8:8080/api/v1",
    });
  });
});

describe("pdfPageCount", () => {
  test("reads /Count from a plain page tree", () => {
    expect(pdfPageCount(Buffer.from(pdfWithPages(7), "latin1"))).toBe(7);
  });

  test("reads /Count from an object stream", () => {
    const objects = "2 0 << /Type /Pages /Kids [] /Count 25 >>";
    const packed = deflateSync(Buffer.from(objects, "latin1"));
    const pdf = Buffer.concat([
      Buffer.from(
        `%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`,
        "latin1",
      ),
      packed,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);
    expect(pdfPageCount(pdf)).toBe(25);
  });

  test("ignores an object stream that inflates past the size cap", () => {
    const objects = Buffer.concat([
      Buffer.from("2 0 << /Type /Pages /Kids [] /Count 5 >>", "latin1"),
      Buffer.alloc(16 * 1024 * 1024, 0x20),
    ]);
    const packed = deflateSync(objects);
    const pdf = Buffer.concat([
      Buffer.from(
        `%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`,
        "latin1",
      ),
      packed,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);
    expect(pdfPageCount(pdf)).toBeUndefined();
  });

  test("is undefined without a page tree", () => {
    expect(
      pdfPageCount(Buffer.from("%PDF-1.4\n%%EOF", "latin1")),
    ).toBeUndefined();
  });
});
