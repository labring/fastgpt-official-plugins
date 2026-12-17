import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const officialPluginCategories = [
  "tools",
  "moderations",
  "external-datasets",
] as const;
const defaultOutput = path.join("dist", "fastgpt-official-plugins.zip");

function resolveOutputPath(): string {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const flagIndex = args.indexOf("--out");

  if (flagIndex === -1) {
    return path.resolve(root, defaultOutput);
  }

  const value = args[flagIndex + 1];

  if (!value) {
    throw new Error("--out requires a path value.");
  }

  return path.resolve(root, value);
}

function listOfficialPlugins(): string[] {
  const plugins: string[] = [];

  for (const category of officialPluginCategories) {
    const categoryRoot = path.join(root, "packages", category);
    if (!fs.existsSync(categoryRoot)) continue;

    for (const entry of fs.readdirSync(categoryRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;

      const pluginPath = `packages/${category}/${entry.name}`;
      if (fs.existsSync(path.join(root, pluginPath, "package.json"))) {
        plugins.push(pluginPath);
      }
    }
  }

  return plugins.sort((a, b) => a.localeCompare(b));
}

function collectPluginPkgFiles(pluginPath: string): string[] {
  const pluginDir = path.join(root, pluginPath);

  return fs
    .readdirSync(pluginDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".pkg"))
    .map((entry) => path.join(pluginDir, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

function main(): void {
  const outputPath = resolveOutputPath();
  const plugins = listOfficialPlugins();

  if (plugins.length === 0) {
    throw new Error(
      "No official plugins found under packages/tools, packages/moderations, or packages/external-datasets.",
    );
  }

  const pkgFiles: string[] = [];
  const missingPkgPlugins: string[] = [];
  const pkgBasenames = new Map<string, string>();

  for (const plugin of plugins) {
    const pluginPkgFiles = collectPluginPkgFiles(plugin);

    if (pluginPkgFiles.length === 0) {
      missingPkgPlugins.push(plugin);
      continue;
    }

    for (const pkgFile of pluginPkgFiles) {
      const basename = path.basename(pkgFile);
      const existing = pkgBasenames.get(basename);
      if (existing) {
        throw new Error(
          `Duplicate .pkg filename "${basename}" found in both ${path.relative(root, existing)} and ${path.relative(root, pkgFile)}.`,
        );
      }
      pkgBasenames.set(basename, pkgFile);
      pkgFiles.push(pkgFile);
    }
  }

  if (missingPkgPlugins.length > 0) {
    throw new Error(
      `Missing .pkg for ${missingPkgPlugins.length} plugin(s): ${missingPkgPlugins.join(", ")}. Run \`pnpm run pack:official\` first.`,
    );
  }

  const zipProbe = spawnSync("zip", ["-v"], { stdio: "ignore" });

  if (zipProbe.error || zipProbe.status !== 0) {
    throw new Error("`zip` CLI is required but was not found in PATH.");
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.rmSync(outputPath, { force: true });

  const zipResult = spawnSync(
    "zip",
    ["-j", "-X", "-q", outputPath, ...pkgFiles],
    {
      stdio: "inherit",
    },
  );

  if (zipResult.status !== 0) {
    throw new Error(`zip exited with code ${String(zipResult.status)}.`);
  }

  const zipBuffer = fs.readFileSync(outputPath);
  const lines = [
    `output=${path.relative(root, outputPath)}`,
    `tools=${plugins.length}`,
    `pkgs=${pkgFiles.length}`,
    `bytes=${zipBuffer.byteLength}`,
    `sha256=${createHash("sha256").update(zipBuffer).digest("hex")}`,
  ];

  console.log(lines.join("\n"));

  const githubOutput = process.env.GITHUB_OUTPUT;

  if (githubOutput) {
    fs.appendFileSync(githubOutput, `${lines.join("\n")}\n`);
  }
}

main();
