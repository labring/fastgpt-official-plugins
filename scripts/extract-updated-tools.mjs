import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const officialPluginCategories = new Set([
  "tools",
  "moderations",
  "external-datasets",
]);

function runGit(args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function getChangedFiles(baseSha, headSha) {
  const output = runGit([
    "diff",
    "--name-only",
    baseSha,
    headSha,
    "--",
    "packages",
  ]);

  return output
    .split(/\r?\n/)
    .map((filePath) => filePath.trim())
    .filter(Boolean);
}

function collectUpdatedTools(changedFiles) {
  const updatedTools = new Set();

  for (const filePath of changedFiles) {
    const parts = filePath.split("/");
    const category = parts[1];
    const pluginName = parts[2];
    const isOfficialPluginPath =
      parts[0] === "packages" &&
      officialPluginCategories.has(category) &&
      Boolean(pluginName);

    if (!isOfficialPluginPath) continue;

    const names = filePath.startsWith(
      "packages/external-datasets/shared/chunks/",
    )
      ? fs.readdirSync(path.join(root, "packages", category))
      : [pluginName];
    for (const name of names) {
      const pluginPath = `packages/${category}/${name}`;
      if (fs.existsSync(path.join(root, pluginPath, "package.json"))) {
        updatedTools.add(pluginPath);
      }
    }
  }

  return [...updatedTools].sort((a, b) => a.localeCompare(b));
}

function appendOutput(name, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;

  fs.appendFileSync(outputPath, `${name}=${value}\n`);
}

function appendSummary(tools, baseSha, headSha) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;

  const lines = [
    "## Updated plugins",
    "",
    `Diff range: \`${baseSha}..${headSha}\``,
    "",
    tools.length === 0
      ? "No updated plugins were detected under `packages/tools`, `packages/moderations`, or `packages/external-datasets`."
      : tools.map((tool) => `- ${tool}`).join("\n"),
    "",
  ];

  fs.appendFileSync(summaryPath, lines.join("\n"));
}

function main() {
  const [baseSha, headSha = "HEAD"] = process.argv.slice(2);

  if (!baseSha) {
    throw new Error(
      "Usage: node scripts/extract-updated-tools.mjs <base-sha> [head-sha]",
    );
  }

  const changedFiles = getChangedFiles(baseSha, headSha);
  const updatedTools = collectUpdatedTools(changedFiles);
  const toolsJson = JSON.stringify(updatedTools);

  fs.writeFileSync(path.join(root, "updated-tools.json"), `${toolsJson}\n`);
  appendOutput("has_changes", String(updatedTools.length > 0));
  appendOutput("tools", toolsJson);
  appendSummary(updatedTools, baseSha, headSha);

  console.log(`Diff range: ${baseSha}..${headSha}`);
  console.log(`Changed files: ${changedFiles.length}`);
  console.log(`Updated tools: ${toolsJson}`);
}

main();
