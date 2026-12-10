import { extname } from "node:path";
import postcss from "prettier/plugins/postcss";
import ts from "typescript";

const directive = /^\s*(?:(?:\/\/|#)\s*(codestyle:ignore-file|no-cs)|\/\*\s*(codestyle:ignore-file|no-cs)\s*\*\/)\s*$/;
const cssParser = postcss.parsers.css;

const sourceLines = source => source.match(/[^\n]*\n|[^\n]+$/g) ?? [];

export function hasDirectives(source) {
  return (source.includes("no-cs") || source.includes("codestyle:ignore-file")) &&
    sourceLines(source).some(line => directive.test(line));
}

export function ignoreFileHeader(path, source) {
  if (!source.includes("codestyle:ignore-file")) return false;
  const first = source.trimStart().split("\n", 1)[0];
  const match = directive.exec(first);
  if ((match?.[1] ?? match?.[2]) !== "codestyle:ignore-file") return false;
  switch (extname(path)) {
    case ".py": return first.startsWith("#");
    case ".css": return first.startsWith("/*");
    default: return first.startsWith("//") || first.startsWith("/*");
  }
}

export async function cssTree(source) {
  try {
    return await cssParser.parse(source);
  } catch {
    return undefined;
  }
}

export async function frontendDirectiveSyntax(path, source) {
  const commentLines = new Set();
  const units = [];
  const hasNext = source.includes("no-cs");
  const lines = hasNext ? sourceLines(source) : [];
  const byteColumn = (line, column) => Buffer.byteLength(lines[line - 1]?.slice(0, column) ?? "");
  if (extname(path) === ".css") {
    function visit(node) {
      if (node.type === "css-comment") commentLines.add(node.source.start.line);
      if (hasNext && ["css-rule", "css-atrule", "css-decl"].includes(node.type)) {
        const { start, end } = node.source;
        units.push({
          first: start.line,
          startByte: byteColumn(start.line, start.column - 1),
          last: end.line,
          endByte: byteColumn(end.line, end.column),
        });
      }
      for (const child of node.nodes ?? []) visit(child);
    }
    const tree = await cssTree(source);
    if (tree) visit(tree);
  } else {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const position = offset => file.getLineAndCharacterOfPosition(offset);
    function visit(node) {
      // 模板、JSX 文本和文档注释内部的文本不是独立注释。
      if (ts.isJSDoc(node) || ts.isJsxText(node)) return;
      const children = node.getChildren(file);
      if (!children.length) {
        for (const { pos } of ts.getLeadingCommentRanges(source, node.pos) ?? []) {
          commentLines.add(position(pos).line + 1);
        }
      }
      if (hasNext && (ts.isStatement(node) || ts.isClassElement(node) || ts.isTypeElement(node) || ts.isEnumMember(node))) {
        const first = position(node.getStart(file));
        const last = position(node.end);
        const parent = node.parent;
        const needsStatement = ts.isIfStatement(parent) ?
          node === parent.thenStatement || node === parent.elseStatement :
          (ts.isIterationStatement(parent, false) || ts.isWithStatement(parent) || ts.isLabeledStatement(parent)) &&
            node === parent.statement;
        units.push({
          first: first.line + 1,
          startByte: byteColumn(first.line + 1, first.character),
          last: last.line + 1,
          endByte: byteColumn(last.line + 1, last.character),
          comma: ts.isEnumMember(node) || ts.isTypeElement(node),
          needsStatement,
        });
      }
      for (const child of children) visit(child);
    }
    visit(file);
  }
  return { commentLines: [...commentLines], units };
}

function triviaOnly(text, extension) {
  const comment = extension === ".py" ? /#[^\r\n]*/g :
    extension === ".css" ? /\/\*[\s\S]*?\*\//g : /\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
  return !text.replace(comment, "").trim();
}

function characterOffset(line, byte) {
  return Buffer.from(line).subarray(0, byte).toString().length;
}

function pythonIndent(line) {
  let column = 0;
  for (const character of line.match(/^[ \t\f]*/)[0]) {
    if (character === "\f") column = 0;
    else column += character === "\t" ? 8 - column % 8 : 1;
  }
  return column;
}

function nextRange(extension, lines, marker, unit) {
  if (!unit) return undefined;
  const { first, startByte, last, endByte, comma, needsStatement } = unit;
  const startLine = lines[first - 1];
  if (!startLine || !lines[last - 1]) return undefined;
  if (extension === ".py" && pythonIndent(startLine) < pythonIndent(lines[marker - 1])) return undefined;
  const start = characterOffset(startLine, startByte);
  const gap = lines.slice(marker, first - 1).join("") + startLine.slice(0, start);
  if (!triviaOnly(gap, extension)) return undefined;

  const lastLine = lines[last - 1];
  let end = characterOffset(lastLine, endByte);
  const separator = lastLine.slice(end).match(comma ? /^[ \t]*[;,]/ : /^[ \t]*;/);
  if (separator) end += separator[0].length;
  return {
    first: marker,
    last,
    endColumn: triviaOnly(lastLine.slice(end), extension) ? undefined : end,
    indent: startLine.match(/^[ \t]*/)[0],
    needsStatement,
  };
}

export function protectedRanges(path, source, { commentLines = [], units = [] }) {
  const lines = sourceLines(source);
  const extension = extname(path);
  const commentStart = extension === ".py" ? "#" : extension === ".css" ? "/*" : "//";
  units.sort((a, b) => a.first - b.first || a.startByte - b.startByte || b.last - a.last || b.endByte - a.endByte);
  const regions = [];
  let unitIndex = 0;
  for (const number of [...new Set(commentLines)].sort((a, b) => a - b)) {
    const match = directive.exec(lines[number - 1] ?? "");
    if (!match) continue;
    const kind = match[1] ?? match[2];
    if (kind === "codestyle:ignore-file") return { ignored: true, ranges: [] };
    if (!lines[number - 1].trimStart().startsWith(commentStart)) continue;
    if (regions.at(-1)?.last >= number) continue;
    while (unitIndex < units.length && units[unitIndex].first <= number) unitIndex++;
    const region = nextRange(extension, lines, number, units[unitIndex]);
    if (region) regions.push(region);
  }
  return { ignored: false, ranges: regions };
}

export function maskRegions(path, source, ranges) {
  const lines = sourceLines(source);
  let prefix = "codestyle-protected-";
  while (source.includes(prefix)) prefix += "-";
  const extension = extname(path);
  const regions = ranges.map(({ first, last, endColumn, indent, needsStatement }, index) => {
    const key = prefix + index;
    // Python 的整个缩进块都被保护时也需要一条可解析的语句。
    const marker = extension === ".py" ? `pass  # ${key}` :
      extension === ".css" ? `/* ${key} */` : `${needsStatement ? "; " : ""}// ${key}`;
    const indentation = indent ?? lines[first - 1].match(/^[ \t]*/)[0];
    const ending = lines[first - 1].endsWith("\r\n") ? "\r\n" : "\n";
    const original = lines.slice(first - 1, last);
    const remainder = [];
    if (endColumn !== undefined) {
      const final = original.at(-1);
      remainder.push(indentation + final.slice(endColumn).trimStart());
      original[original.length - 1] = final.slice(0, endColumn) + ending;
    }
    return { first, last, marker, placeholder: indentation + marker + ending, original, remainder };
  });
  for (const { first, last, placeholder, remainder } of regions.toReversed()) {
    lines.splice(first - 1, last - first + 1, placeholder, ...remainder);
  }
  return { source: lines.join(""), regions };
}

export function restoreRegions(source, regions) {
  const lines = sourceLines(source);
  let next = 0;
  const output = [];
  const ranges = [];
  for (const line of lines) {
    const region = regions[next];
    if (!region || line.trim() !== region.marker) {
      output.push(line);
      continue;
    }
    const first = output.length + 1;
    for (const original of region.original) output.push(original);
    ranges.push({ first, last: output.length });
    next++;
  }
  // 格式化器移动、丢弃或改写占位注释时，保留原文件。
  if (next !== regions.length) return undefined;
  return { source: output.join(""), ranges };
}

export function outsideRegions(issues, ranges) {
  return issues.filter(issue => ["parse", "read", "format-ignore"].includes(issue.rule) ||
    !ranges.some(({ first, last, endColumn }) => first <= issue.line && issue.line <= last &&
      (issue.line < last || endColumn === undefined || issue.column <= endColumn)));
}
