#!/usr/bin/env node
import { parseArgs } from "node:util";
import { checkProject, formatProject } from "../src/index.mjs";
import { initProjectConfig } from "../src/config.mjs";

const help = `用法
  codestyle init [目录]
  codestyle lint [路径...] [--fix]
  codestyle format [路径...]

init 在目标目录生成带中文注释的 .aistyle.yaml。已存在配置时跳过。
lint 默认只读检查。加 --fix 或使用 format 即可写回格式。
check 是 lint 的别名，fmt 是 format 的别名。
路径相对于 --root。未指定路径时扫描整个项目。支持 --json 输出。
默认依次查找 .aistyle.yaml、.aistyle.yml 和 .aistyle.json，可用 --config 指定配置。`;

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      root: { type: "string" },
      config: { type: "string" },
      json: { type: "boolean" },
      fix: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(help);
    return;
  }
  const [command, ...paths] = positionals;
  if (command === "init") {
    if (paths.length > 1 || (paths.length && values.root !== undefined)) {
      throw new Error("init 只接受一个目录，可用位置参数或 --root 指定。");
    }
    if (values.config !== undefined || values.fix) throw new Error("init 不接受 --config 或 --fix。");
    const result = await initProjectConfig(paths[0] ?? values.root);
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const { path, created } = result;
      console.log(created ? `已生成 ${path}` : `已有配置 ${path}，已跳过初始化。`);
    }
    return;
  }
  const lint = command === "lint" || command === "check";
  if (!lint && command !== "format" && command !== "fmt") throw new Error(help);
  const operation = lint && !values.fix ? checkProject : formatProject;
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
