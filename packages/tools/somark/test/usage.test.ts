import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import plugin from "../index";
import { queryUsage, UsageInputType } from "../src/usage";

vi.mock("../utils/delay", () => ({
  delay: vi.fn(() => Promise.resolve()),
}));

const DATA = {
  remaining_paid_pages: 1200,
  remaining_free_pages_today: 8,
  remaining_free_pages_this_month: 180,
};
const USAGE = {
  consumed_total_pages: 57,
  projects: [
    { project_id: "prj_60", project_name: "contracts", consumed_pages: 50 },
    { project_id: null, project_name: null, consumed_pages: 7 },
  ],
};

type Reply = { status?: number; body: unknown } | Error;
let calls: { url: string; form: Record<string, string> }[] = [];
let replies: Reply[] = [];

const ok = (usage: unknown): Reply => ({
  body: { code: 0, data: { ...DATA, usage } },
});

const run = (input: Record<string, unknown> = {}) =>
  queryUsage(
    UsageInputType.parse({
      site: "Mainland China (somark.cn)",
      apiKey: "sk-test",
      allowUsage: true,
      ...input,
    }),
  );

beforeEach(() => {
  calls = [];
  replies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      expect(init.body).toBeInstanceOf(URLSearchParams);
      calls.push({
        url,
        form: Object.fromEntries(init.body as URLSearchParams),
      });
      const reply = replies.shift();
      if (!reply) throw new Error(`unexpected fetch: ${url}`);
      if (reply instanceof Error) throw reply;
      return new Response(
        typeof reply.body === "string"
          ? reply.body
          : JSON.stringify(reply.body),
        { status: reply.status ?? 200 },
      );
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("used pages", () => {
  test("reads the documented names", async () => {
    replies = [ok(USAGE)];
    expect(await run()).toEqual({
      remainingPaidPages: 1200,
      remainingFreePagesToday: 8,
      remainingFreePagesThisMonth: 180,
      totalPages: 57,
      projects: [
        { projectId: "prj_60", projectName: "contracts", totalPages: 50 },
        { projectId: "", projectName: "", totalPages: 7 },
      ],
    });
    expect(calls).toEqual([
      { url: "https://somark.cn/api/v1/usage", form: { api_key: "sk-test" } },
    ]);
  });

  test("falls back to the names of older servers", async () => {
    replies = [
      ok({
        total_pages: 9,
        projects: [{ project_id: "prj_1", total_pages: 9 }],
      }),
    ];
    const result = await run();
    expect(result.totalPages).toBe(9);
    expect(result.projects[0]?.totalPages).toBe(9);
  });

  test("a documented zero wins over the older name", async () => {
    replies = [ok({ consumed_total_pages: 0, total_pages: 99 })];
    expect((await run()).totalPages).toBe(0);
  });
});

describe("the switch that allows the query", () => {
  const secrets = {
    site: "Mainland China (somark.cn)" as const,
    apiKey: "sk-test",
  };
  const systemVar = {} as never;
  const usageTool = () => {
    const found = (
      plugin as unknown as {
        getToolHandler(id: string): {
          handler(input: unknown, ctx: unknown): Promise<unknown>;
        };
      }
    ).getToolHandler("usage");
    return found;
  };

  test.each([
    undefined,
    false,
    null,
    "",
    "false",
    1,
  ])("is off for %o, and nothing is sent", async (allowUsage) => {
    await expect(run({ allowUsage })).rejects.toThrow(
      "Usage queries are turned off",
    );
    expect(calls).toHaveLength(0);
  });

  test("cannot be turned on by an input", async () => {
    await expect(
      usageTool().handler({ allowUsage: true }, { secrets, systemVar }),
    ).rejects.toThrow("Usage queries are turned off");
    expect(calls).toHaveLength(0);
  });

  test("is read from the secrets", async () => {
    replies = [ok(USAGE)];
    await expect(
      usageTool().handler(
        { projectId: "prj_60" },
        { secrets: { ...secrets, allowUsage: true }, systemVar },
      ),
    ).resolves.toMatchObject({ totalPages: 57 });
    expect(calls[0]?.form.project_id).toBe("prj_60");
  });
});

describe("request", () => {
  test("sends only the filters that are filled in", async () => {
    replies = [ok(USAGE)];
    await run({ projectId: " prj_60 ", startDate: "2026-12-01", endDate: "" });
    expect(calls[0]?.form).toEqual({
      api_key: "sk-test",
      project_id: "prj_60",
      start_date: "2026-12-01",
    });
  });

  test.each([
    [{ startDate: "2026-02-30" }, "real date"],
    [{ endDate: "12/01/2026" }, "real date"],
    [{ startDate: "2026-12-02", endDate: "2026-12-01" }, "cannot be after"],
    [{ apiKey: " " }, "API Key is required to check usage"],
    [{ site: "" }, "Choose a SoMark site"],
    [{ site: "OXR Free API", apiKey: "" }, "no usage to check"],
    [{ site: "Private deployment" }, "private deployment address"],
    [{ site: "Private deployment", baseUrl: "somark.cn" }, "Service address"],
    [
      { site: "Private deployment", baseUrl: "http://somark.cn/api/v1" },
      "https://",
    ],
    [
      {
        site: "Private deployment",
        baseUrl: "https://free-oxr.somark.cn/api/v1",
      },
      "no usage to check",
    ],
  ])("refuses %o before sending anything", async (input, message) => {
    await expect(run(input)).rejects.toThrow(message);
    expect(calls).toHaveLength(0);
  });

  test.each([
    ["Mainland China (somark.cn)", "https://somark.cn/api/v1/usage"],
    ["Global (somark.ai)", "https://somark.ai/api/v1/usage"],
    ["Private deployment", "http://10.0.0.5:8000/api/v1/usage"],
  ])("site %s goes to %s", async (site, url) => {
    replies = [ok(USAGE)];
    await run({ site, baseUrl: "http://10.0.0.5:8000/api/v1" });
    expect(calls[0]?.url).toBe(url);
  });
});

describe("failures", () => {
  test("sends again after a rate limit and a 503", async () => {
    replies = [
      { body: { code: 1101 } },
      { status: 503, body: "<html>busy</html>" },
      ok(USAGE),
    ];
    expect((await run()).totalPages).toBe(57);
    expect(calls).toHaveLength(3);
  });

  test("gives up after two resends", async () => {
    replies = [new Error("x"), new Error("x"), new Error("x")];
    await expect(run()).rejects.toThrow(/somark\.cn.* failed/);
    expect(calls).toHaveLength(3);
  });

  test.each([
    [1107, "Invalid or missing API key"],
    [1206, "No such project"],
  ])("explains code %i and does not send again", async (code, message) => {
    replies = [{ body: { code, message: "server text" } }];
    await expect(run()).rejects.toThrow(message);
    expect(calls).toHaveLength(1);
  });

  test("never shows the API key", async () => {
    replies = [{ status: 401, body: { code: 9, message: "denied" } }];
    const error = await run().catch((err: Error) => err);
    expect((error as Error).message).toMatch(/HTTP 401, code=9.*denied/);
    expect((error as Error).message).not.toContain("sk-test");
  });
});
