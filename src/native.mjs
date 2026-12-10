import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, extname, posix, resolve } from "node:path";
import { parse } from "yaml";
import { readSource } from "./project.mjs";

const golangciNames = [".golangci.yml", ".golangci.yaml"];

export async function nativeCommands(root, files, config) {
  const configs = new Map();
  function goConfig(directory) {
    if (!configs.has(directory)) {
      configs.set(directory, (async () => {
        for (const name of golangciNames) {
          const path = resolve(directory, name);
          try {
            const data = await readFile(path, "utf8");
            return { path, v2: String(parse(data)?.version) === "2" };
          } catch (error) {
            if (error.code !== "ENOENT") throw new Error(`${path}: ${error.message}`, { cause: error });
          }
        }
        return directory === root ? undefined : goConfig(dirname(directory));
      })());
    }
    return configs.get(directory);
  }

  return Promise.all(files.map(async file => {
    const extension = extname(file.path);
    const language = { ".go": "go", ".py": "python", ".css": "css", ".java": "java" }[extension] ?? "frontend";
    const { format, check } = config[language];
    if (language === "go" && !format.length && !check.length) {
      const cwd = resolve(root, posix.dirname(file.path));
      const settings = await goConfig(cwd);
      if (settings) {
        const fmt = ["golangci-lint", "fmt", "--config", settings.path];
        return {
          cwd,
          format: settings.v2 ? [...fmt, "--stdin"] : [],
          diff: settings.v2 ? [...fmt, "--diff", `./${posix.basename(file.path)}`] : [],
          check: ["golangci-lint", "run", "--config", settings.path, "."],
        };
      }
    }
    const expand = args => args.map(arg => {
      if (arg === "{file}") return `./${file.path}`;
      if (arg === "{dir}") return `./${posix.dirname(file.path)}`;
      return arg;
    });
    return { cwd: root, format: expand(format), check: expand(check) };
  }));
}

function invoke(file, cwd, [command, ...args], source) {
  const result = spawnSync(command, args, {
    cwd,
    input: source,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const detail = result.stderr?.toString().trim() || result.stdout?.toString().trim();
  const lintIssue = source === undefined && result.status === 1;
  if (result.error || (result.status !== 0 && !lintIssue)) {
    throw new Error(`${file.path}: ${command}: ${result.error?.message || detail || result.signal || result.status}`);
  }
  return result;
}

export function nativeFormat(files, commands) {
  return files.map((file, index) => {
    const { cwd, format, diff } = commands[index];
    if (!format.length) return file;
    // golangci-lint 的 stdin 模式没有文件名，先用真实路径应用格式化器的排除规则。
    if (diff?.length && invoke(file, cwd, diff).status === 0) return file;
    const result = invoke(file, cwd, format, file.source);
    const source = readSource(result.stdout, file.path);
    if (!source && file.source.trim()) {
      throw new Error(`${file.path}: ${format[0]} 未返回格式化源码。`);
    }
    return { ...file, source };
  });
}

export function nativeCheck(files, commands) {
  const checked = new Set();
  const diagnostics = [];
  for (const [index, file] of files.entries()) {
    const { cwd, check } = commands[index];
    if (!check.length) continue;
    const key = JSON.stringify([cwd, check]);
    if (checked.has(key)) continue;
    checked.add(key);
    const { status, stdout, stderr } = invoke(file, cwd, check);
    if (status === 1) {
      const message = [stdout, stderr].map(text => text.toString().trim()).filter(Boolean).join("\n");
      diagnostics.push({
        path: file.path,
        line: 1,
        column: 1,
        rule: "native-lint",
        message: message || check[0] + " 报告了检查问题。",
      });
    }
  }
  return diagnostics;
}
