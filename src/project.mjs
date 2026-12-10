import { execFile } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, isAbsolute, posix, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const extensions = new Set([
  ".go", ".py", ".java", ".css", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
]);
const excludedDirectories = new Set([
  ".cache", ".git", ".gradle", ".hg", ".idea", ".mypy_cache", ".mygo", ".next", ".nuxt", ".output",
  ".pytest_cache", ".ruff_cache", ".svn", ".svelte-kit", ".task", ".toolchains", ".tox", ".turbo", ".venv",
  ".vscode", ".yarn", "__pycache__", "coverage", "dist", "htmlcov", "node_modules", "playwright-report",
  "test-results", "vendor", "venv",
]);
const outputDirectories = new Set(["build", "out", "target"]);
const generatedHeader = /^(?:\s*(?:\/\/|#|\/\*|\*)\s*)(?:Code generated .*DO NOT EDIT\.|@generated\b)/m;
const compactOutput = /\.(?:min|bundle)\.(?:[cm]?js|css)$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const run = promisify(execFile);

function sourceFile(path) {
  return extensions.has(extname(path)) && !compactOutput.test(path);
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

async function selectedPaths(
  root,
  paths,
  directoriesOnly = false
) {
  const selections = await Promise.all(paths.map(async path => {
    const local = relative(root, resolve(root, path));
    if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`)) {
      throw new Error(`路径超出项目目录：${path}`);
    }
    if (local) {
      const info = await lstat(resolve(root, local));
      if (info.isSymbolicLink()) throw new Error(`请直接指定源码路径：${path}`);
      if (directoriesOnly && !info.isDirectory()) throw new Error(`directories 中的路径必须是目录：${path}`);
    }
    return local.split(sep).join("/");
  }));
  return selections.includes("") ? [] : selections;
}

function selected(
  path,
  directory,
  scope
) {
  return scope.length === 0 || scope.some(entry => path === entry || path.startsWith(`${entry}/`) ||
    (directory && entry.startsWith(`${path}/`)));
}

function git(root, args) {
  return run("git", args, {
    cwd: root,
    env: { ...process.env, LC_ALL: "C" },
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
}

async function gitChanges(root, excludes) {
  // 分开比较索引和工作区，暂存后再次编辑的文件也保留在候选中。
  const diff = ["diff", "--name-only", "--no-renames", "-z", "--relative", "--diff-filter=ACMT"];
  const results = await Promise.all([
    git(root, [...diff, "--cached", "--"]),
    git(root, [...diff, "--"]),
    git(root, ["ls-files", "-z", "--others", "--exclude-standard", ...excludes, "--"]),
  ]);
  return results.flatMap(({ stdout }) => stdout.split("\0"));
}

async function gitInventory(root, onlyChanged) {
  // 这些目录通常存放构建产物，但项目可能在其中跟踪手写脚本。只从 Git 的未跟踪文件中排除它们。
  const excludes = [...excludedDirectories, ...outputDirectories].map(name => `--exclude=${name}/`);
  let paths;
  try {
    if (onlyChanged) {
      const { stdout } = await git(root, ["rev-parse", "--is-inside-work-tree"]);
      if (stdout.trim() !== "true") throw new Error("--changed 需要 Git 工作区。");
      paths = await gitChanges(root, excludes);
    } else {
      const { stdout } = await git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", ...excludes, "--"]);
      paths = stdout.split("\0");
    }
  } catch (error) {
    if (error.code === "ENOENT" || /not a git repository/i.test(error.stderr ?? "")) {
      if (onlyChanged) throw new Error("--changed 需要 Git 和 Git 工作区。", { cause: error });
      return undefined;
    }
    throw error;
  }

  const files = new Set(paths.filter(sourceFile));
  const directories = new Set();
  for (const path of files) {
    for (let parent = posix.dirname(path); parent !== "." && !directories.has(parent); parent = posix.dirname(parent)) {
      directories.add(parent);
    }
  }
  return { files, directories };
}

async function isNestedRepository(path) {
  try {
    await lstat(resolve(path, ".git"));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function projectFiles(
  root,
  { ignore, directories },
  paths,
  onlyChanged
) {
  const files = [];
  const [specified, configured, git] = await Promise.all([
    selectedPaths(root, paths),
    selectedPaths(root, directories, true),
    gitInventory(root, onlyChanged),
  ]);

  async function visit(directory) {
    const entries = await readdir(resolve(root, directory), { withFileTypes: true });
    for (const entry of entries) {
      const path = posix.join(directory, entry.name);
      const folder = entry.isDirectory();
      if (!selected(path, folder, specified) || !selected(path, folder, configured) || ignoredPath(path, ignore)) {
        continue;
      }
      if (folder) {
        if (excludedDirectories.has(entry.name) || (git && !git.directories.has(path))) continue;
        if (!git && (outputDirectories.has(entry.name) || await isNestedRepository(resolve(root, path)))) continue;
        await visit(path);
      } else if (entry.isFile() && sourceFile(path) && (!git || git.files.has(path))) {
        const source = readSource(await readFile(resolve(root, path)), path);
        if (!generatedSource(source)) {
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
