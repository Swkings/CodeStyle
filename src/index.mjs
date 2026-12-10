import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, lstat, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFrontend, formatFrontend, sameFrontendSyntax } from "./frontend.mjs";
import { readProjectConfig } from "./config.mjs";
import {
  cssTree,
  frontendDirectiveSyntax,
  hasDirectives,
  ignoreFileHeader,
  maskRegions,
  outsideRegions,
  protectedRanges,
  restoreRegions,
} from "./directives.mjs";
import { nativeCheck, nativeCommands, nativeFormat } from "./native.mjs";
import { projectFiles, readSource } from "./project.mjs";
import { checkWidth } from "./width.mjs";

export { checkWidth } from "./width.mjs";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const helpers = {
  ".go": { language: "go", command: "go", args: ["run", "-mod=readonly", "."], cwd: resolve(packageRoot, "go") },
  ".py": { language: "python", command: "python3", args: ["-B", "python/style.py"], cwd: packageRoot },
  ".java": { language: "java", command: "java", args: ["java/JavaStyle.java"], cwd: packageRoot },
};

function javaInput(files, sources, write, config, commentsOnly, verifyOriginal) {
  const {
    minParameters, minArguments, sortImports, blankLineAfterTypeOpening,
    indentWidth, continuationIndent, annotationsOnOwnLine,
  } = config.java;
  // JDK 源文件启动器可直接运行辅助程序。每行 Base64 保持文件名和源码的边界。
  const lines = [[
    write, minParameters, minArguments, sortImports, blankLineAfterTypeOpening, config.maxWidth,
    config.tabWidth, indentWidth, continuationIndent, annotationsOnOwnLine,
    commentsOnly ? "comments" : verifyOriginal ? "verify" : "normal",
  ].join("|")];
  const encode = value => Buffer.from(value, "utf8").toString("base64");
  for (const { path, source } of files) {
    lines.push(encode(path), encode(sources.get(path) ?? source));
    if (verifyOriginal) lines.push(encode(source));
  }
  return lines.join("\n") + "\n";
}

function runHelper(
  helper,
  root,
  files,
  sources,
  write,
  config,
  { commentsOnly = false, verifyOriginal = false } = {},
) {
  if (files.length === 0) return [];
  const input = helper.language === "java" ?
    javaInput(files, sources, write, config, commentsOnly, verifyOriginal) : JSON.stringify({
      root,
      files: files.map(file => file.path),
      sources: Object.fromEntries(files.filter(file => sources.has(file.path))
        .map(file => [file.path, sources.get(file.path)])),
      write,
      commentsOnly,
      verifyOriginal,
      maxWidth: config.maxWidth,
      tabWidth: config.tabWidth,
      style: config[helper.language],
    });
  const result = spawnSync(helper.command, helper.args, {
    cwd: helper.cwd,
    input,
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
  const temp = `${path}.${randomUUID()}.codestyle-tmp`;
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

async function fileDirectives(root, files, style) {
  const headers = new Map(files.filter(file => ignoreFileHeader(file.path, file.source))
    .map(file => [file.path, { ignored: true, ranges: [] }]));
  const marked = files.filter(file => !headers.has(file.path) && hasDirectives(file.source));
  const comments = new Map();
  for (const [extension, helper] of Object.entries(helpers)) {
    const group = marked.filter(file => extname(file.path) === extension);
    const sources = new Map(group.map(file => [file.path, file.source]));
    for (const result of runHelper(helper, root, group, sources, false, style, { commentsOnly: true })) {
      comments.set(result.path, result);
    }
  }
  for (const { path, source } of marked) {
    const syntax = comments.get(path) ?? await frontendDirectiveSyntax(path, source);
    headers.set(path, protectedRanges(path, source, syntax));
  }
  return headers;
}

async function evaluateSources(root, files, sources, write, style, verifyOriginal = false) {
  const results = new Map();
  for (const [extension, helper] of Object.entries(helpers)) {
    const group = files.filter(file => extname(file.path) === extension);
    for (const result of runHelper(helper, root, group, sources, write, style, { verifyOriginal })) {
      results.set(result.path, result);
    }
  }
  for (const file of files) {
    const { path } = file;
    if (results.has(path)) continue;
    const source = sources.get(path) ?? file.source;
    const output = write ? await formatFrontend(path, source, style) : source;
    const diagnostics = checkFrontend(path, output, style.frontend);
    if (verifyOriginal && source !== file.source && diagnostics.every(issue => issue.rule !== "parse")) {
      const valid = extname(path) === ".css" ? Boolean(await cssTree(source)) :
        sameFrontendSyntax(path, file.source, source);
      if (!valid) diagnostics.push({ line: 1, column: 1, rule: "format-restore", message: "恢复片段后语法结构发生变化。" });
    }
    results.set(path, { path, output, diagnostics });
  }
  return results;
}

function formattingFailed(result) {
  return result.diagnostics.some(issue =>
    ["parse", "read", "go-format", "python-format", "java-format", "format-restore"].includes(issue.rule));
}

function protectionIssue(ranges) {
  return {
    line: ranges[0].first,
    column: 1,
    rule: "format-ignore",
    message: "无法安全格式化标记周围的代码。请将注释放在完整语句或声明的边界。",
  };
}

async function processProject(
  write,
  { root = ".", paths = [], changed: onlyChanged = false, withLint = false } = {},
) {
  const projectRoot = resolve(root);
  const style = await readProjectConfig(projectRoot);
  const { maxWidth, tabWidth } = style;
  const discovered = await projectFiles(projectRoot, style, paths, onlyChanged);
  const directives = await fileDirectives(projectRoot, discovered, style);
  const files = discovered.filter(file => !directives.get(file.path)?.ignored);
  const commands = withLint ? await nativeCommands(projectRoot, files, style.lint) : undefined;
  const masks = new Map();
  if (write) {
    for (const { path, source } of files) {
      const ranges = directives.get(path)?.ranges;
      if (ranges?.length) masks.set(path, maskRegions(path, source, ranges));
    }
  }
  // 原生格式化器可能改变导入等依赖整份源码的内容。带保护区的文件仅运行原生只读检查。
  const prepared = write && commands ? nativeFormat(files, commands.map((command, index) =>
    masks.has(files[index].path) ? { ...command, format: [] } : command)) : files;
  const sources = new Map(prepared.flatMap((file, index) => {
    const source = masks.get(file.path)?.source ?? file.source;
    return source === files[index].source ? [] : [[file.path, source]];
  }));
  const results = await evaluateSources(projectRoot, files, sources, write, style);

  const restored = new Map();
  for (const { path, source } of files) {
    const mask = masks.get(path);
    if (!mask) continue;
    const result = results.get(path);
    if (formattingFailed(result)) continue;
    const formatted = originalNewlines(source, result.output ?? mask.source);
    const combined = restoreRegions(formatted, mask.regions);
    if (combined) restored.set(path, combined);
  }

  // 校验恢复后的完整文件，并在正确的行号上重新检查样式。
  const protectedFiles = files.filter(file => masks.has(file.path));
  const restoredSources = new Map([...restored].map(([path, result]) => [path, result.source]));
  const verified = await evaluateSources(projectRoot, protectedFiles, restoredSources, false, style, true);

  const changed = [];
  const diagnostics = [];
  for (const file of files) {
    const result = verified.get(file.path) ?? results.get(file.path);
    let ranges = directives.get(file.path)?.ranges ?? [];
    let output = formattingFailed(result) ? file.source :
      originalNewlines(file.source, result.output ?? sources.get(file.path) ?? file.source);
    let issues = result.diagnostics;
    if (masks.has(file.path)) {
      const combined = restored.get(file.path);
      if (combined && !formattingFailed(result)) {
        output = combined.source;
        ranges = combined.ranges;
      } else {
        output = file.source;
        issues = [protectionIssue(ranges)];
        if (!combined && formattingFailed(result)) issues.push(...result.diagnostics);
      }
    }
    issues = outsideRegions([...issues, ...checkWidth(output, maxWidth, tabWidth)], ranges);
    issues.sort((a, b) => a.line - b.line || a.column - b.column);
    diagnostics.push(...issues.map(issue => ({ path: file.path, ...issue })));
    if (write && output !== file.source) {
      await replaceSource(projectRoot, file, output);
      changed.push(file.path);
    }
  }
  if (commands) diagnostics.push(...nativeCheck(files, commands));
  return { scanned: files.length, changed, diagnostics };
}

export function checkProject(options) {
  return processProject(false, options);
}

export function formatProject(options) {
  return processProject(true, options);
}
