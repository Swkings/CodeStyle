#!/usr/bin/env node
import { parseArgs } from "node:util";
import { checkProject, formatProject } from "../src/index.mjs";

const help = `用法  aistyle <check|format> [--root 目录] [--config 文件] [--json] [路径...]

check 检查源码，format 写回可安全修复的格式。
路径相对于 --root。未指定路径时扫描整个项目。
默认依次查找 .aistyle.yaml、.aistyle.yml 和 .aistyle.json。`;

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      root: { type: "string" },
      config: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(help);
    return;
  }
  const [command, ...paths] = positionals;
  const operation = command === "check" ? checkProject : command === "format" ? formatProject : undefined;
  if (!operation) throw new Error(help);
  const result = await operation({ root: values.root, config: values.config, paths });
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const { path, line, column, message, rule } of result.diagnostics) {
      console.error(`${path}:${line}:${column}  ${message} [${rule}]`);
    }
    console.log(`检查 ${result.scanned} 个文件，修改 ${result.changed.length} 个，剩余 ${result.diagnostics.length} 项。`);
  }
  if (result.diagnostics.length !== 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
