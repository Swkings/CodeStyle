import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, lstat, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFrontend, formatFrontend } from "./frontend.mjs";
import { projectFiles, readProjectConfig, readSource } from "./project.mjs";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const helpers = {
  ".go": { command: "go", args: ["run", "-mod=readonly", "."], cwd: resolve(packageRoot, "go") },
  ".py": { command: "python3", args: ["-B", resolve(packageRoot, "python/style.py")], cwd: packageRoot },
};

function runHelper(
  helper,
  root,
  files,
  write,
  maxWidth
) {
  if (files.length === 0) return [];
  const result = spawnSync(helper.command, helper.args, {
    cwd: helper.cwd,
    input: JSON.stringify({ root, files: files.map(file => file.path), write, maxWidth }),
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw new Error(`${helper.command}: ${result.error.message}`, { cause: result.error });
  if (result.status !== 0) {
    throw new Error(`${helper.command}: ${result.stderr.trim() || result.signal || result.status}`);
  }
  let output;
  try {
    output = JSON.parse(result.stdout).files;
  } catch (cause) {
    throw new Error(`${helper.command} 返回的结果不是有效的 JSON。`, { cause });
  }
  const paths = new Set(Array.isArray(output) ? output.map(file => file.path) : []);
  if (output?.length !== files.length || paths.size !== files.length ||
      files.some(file => !paths.has(file.path))) {
    throw new Error(`${helper.command} 返回的文件列表与输入不一致。`);
  }
  return output;
}

export function checkWidth(source, maxWidth = 120) {
  const diagnostics = [];
  source.split(/\r\n|\n|\r/).forEach((line, index) => {
    let width = 0;
    for (const char of line) width += char === "\t" ? 4 : 1;
    if (width > maxWidth) {
      diagnostics.push({
        line: index + 1,
        column: maxWidth + 1,
        rule: "line-width",
        message: `代码行有 ${width} 列，超过 ${maxWidth} 列。`,
      });
    }
  });
  return diagnostics;
}

async function replaceSource(
  root,
  file,
  output
) {
  const path = resolve(root, file.path);
  const info = await lstat(path);
  if (!info.isFile() || readSource(await readFile(path), file.path) !== file.source) {
    throw new Error(`${file.path} 在格式化期间发生变动，请重新运行。`);
  }
  const temp = `${path}.${randomUUID()}.aistyle-tmp`;
  const mode = info.mode & 0o777;
  await writeFile(temp, output, { flag: "wx", mode });
  try {
    await chmod(temp, mode);
    await rename(temp, path);
  } catch (error) {
    await unlink(temp);
    throw error;
  }
}

function originalNewlines(source, output) {
  return source.includes("\r\n") && !source.replaceAll("\r\n", "").includes("\n")
    ? output.replace(/\r?\n/g, "\r\n")
    : output;
}

async function processProject(write, { root = ".", paths = [], config } = {}) {
  const projectRoot = resolve(root);
  const { ignore, maxWidth } = await readProjectConfig(projectRoot, config);
  const files = await projectFiles(projectRoot, ignore, paths);
  const results = new Map();
  for (const [extension, helper] of Object.entries(helpers)) {
    const group = files.filter(file => extname(file.path) === extension);
    for (const result of runHelper(helper, projectRoot, group, write, maxWidth)) results.set(result.path, result);
  }
  for (const { path, source } of files) {
    if (results.has(path)) continue;
    const output = write ? await formatFrontend(path, source, { maxWidth }) : source;
    results.set(path, { path, output, diagnostics: checkFrontend(path, output) });
  }

  const changed = [];
  const diagnostics = [];
  for (const file of files) {
    const result = results.get(file.path);
    const output = originalNewlines(file.source, result.output ?? file.source);
    const issues = [...result.diagnostics, ...checkWidth(output, maxWidth)];
    issues.sort((a, b) => a.line - b.line || a.column - b.column);
    diagnostics.push(...issues.map(issue => ({ path: file.path, ...issue })));
    if (write && output !== file.source) {
      await replaceSource(projectRoot, file, output);
      changed.push(file.path);
    }
  }
  return { scanned: files.length, changed, diagnostics };
}

export function checkProject(options) {
  return processProject(false, options);
}

export function formatProject(options) {
  return processProject(true, options);
}
