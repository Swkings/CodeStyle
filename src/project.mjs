import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, isAbsolute, posix, relative, resolve, sep } from "node:path";

const extensions = new Set([
  ".go", ".py", ".css", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
]);
const excludedDirectories = new Set([
  ".git", ".mygo", ".task", ".toolchains", ".venv", "coverage", "dist", "node_modules", "vendor", "__pycache__",
]);
const generatedHeader = /^(?:\s*(?:\/\/|#|\/\*|\*)\s*)(?:Code generated .*DO NOT EDIT\.|@generated\b)/m;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export async function readProjectConfig(root, configFile) {
  const configPath = resolve(root, configFile ?? ".aistyle.json");
  let config;
  try {
    config = JSON.parse(await readFile(configPath, "utf8"));
  } catch (error) {
    if (configFile === undefined && error.code === "ENOENT") return { maxWidth: 120, ignore: [] };
    throw new Error(`${configPath}: ${error.message}`, { cause: error });
  }
  if (!config || Array.isArray(config) || typeof config !== "object") {
    throw new Error(`${configPath}: 配置必须是 JSON 对象。`);
  }
  const { maxWidth = 120, ignore = [] } = config;
  if (!Number.isInteger(maxWidth) || maxWidth < 40) {
    throw new Error(`${configPath}: maxWidth 必须是大于等于 40 的整数。`);
  }
  if (!Array.isArray(ignore) || ignore.some(pattern => typeof pattern !== "string" || !pattern)) {
    throw new Error(`${configPath}: ignore 必须是非空 glob 字符串的数组。`);
  }
  return { maxWidth, ignore };
}

function generatedSource(source) {
  const header = [];
  let blockComment = false;
  for (const line of source.split(/\r?\n/)) {
    const value = line.trimStart();
    if (blockComment || value.startsWith("/*")) {
      header.push(value);
      blockComment = !value.includes("*/");
    } else if (!value || value.startsWith("//") || value.startsWith("#")) {
      header.push(value);
    } else {
      break;
    }
  }
  return generatedHeader.test(header.join("\n"));
}

function ignoredPath(path, patterns) {
  return patterns.some(pattern => posix.matchesGlob(path, pattern) ||
    (pattern.endsWith("/**") && posix.matchesGlob(path, pattern.slice(0, -3))));
}

async function selectedPaths(root, paths) {
  const selections = await Promise.all(paths.map(async path => {
    const local = relative(root, resolve(root, path));
    if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`)) {
      throw new Error(`路径超出项目目录：${path}`);
    }
    if (local) {
      const info = await lstat(resolve(root, local));
      if (info.isSymbolicLink()) throw new Error(`请直接指定源码路径：${path}`);
    }
    return local.split(sep).join("/");
  }));
  return selections.filter(Boolean);
}

export async function projectFiles(
  root,
  patterns,
  paths
) {
  const files = [];
  const selections = await selectedPaths(root, paths);
  const all = paths.some(path => resolve(root, path) === root) || selections.length === 0;
  function selected(path, directory) {
    return all || selections.some(selection => path === selection || path.startsWith(`${selection}/`) ||
      (directory && selection.startsWith(`${path}/`)));
  }

  async function visit(directory) {
    const entries = await readdir(resolve(root, directory), { withFileTypes: true });
    for (const entry of entries) {
      const path = posix.join(directory, entry.name);
      const folder = entry.isDirectory();
      if (!selected(path, folder) || ignoredPath(path, patterns)) continue;
      if (folder && !excludedDirectories.has(entry.name)) {
        await visit(path);
      } else if (entry.isFile() && extensions.has(extname(path))) {
        const source = readSource(await readFile(resolve(root, path)), path);
        if (!generatedSource(source) && !/\.min\.(?:[cm]?js|css)$/.test(path)) {
          files.push({ path, source });
        }
      }
    }
  }

  await visit("");
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export function readSource(buffer, path) {
  try {
    return decoder.decode(buffer);
  } catch (cause) {
    throw new Error(`${path}: 源文件须使用 UTF-8 编码。`, { cause });
  }
}
