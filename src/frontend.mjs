import { extname } from "node:path";
import { format } from "prettier";
import ts from "typescript";
import { defaultStyle } from "./config.mjs";
import { columns } from "./width.mjs";

const parameterRule = { id: "parameters", message: "形参应逐项换行，结束括号另起一行" };
const tupleRule = { id: "return-tuple", message: "返回元组应逐项换行，结束括号另起一行" };
const fieldRule = { id: "type-fields", message: "类型字段应逐项换行，结束括号另起一行" };
const { OpenParenToken, CloseParenToken, OpenBracketToken, CloseBracketToken, OpenBraceToken, CloseBraceToken } =
  ts.SyntaxKind;

function parse(path, source) {
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
}

export function sameFrontendSyntax(path, before, after) {
  function structure(source) {
    const parts = [];
    function visit(node) {
      if (ts.isParenthesizedExpression(node) || ts.isParenthesizedTypeNode(node)) {
        visit(ts.isParenthesizedExpression(node) ? node.expression : node.type);
        return;
      }
      parts.push(node.kind);
      if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isLiteralExpression(node) ||
          ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
        parts.push(node.rawText ?? node.text);
      }
      ts.forEachChild(node, visit);
      parts.push(-1);
    }
    visit(parse(path, source));
    return JSON.stringify(parts);
  }
  return structure(before) === structure(after);
}

function position(file, offset) {
  const { line, character } = file.getLineAndCharacterOfPosition(offset);
  return { line: line + 1, column: character + 1 };
}

function layoutLists(file, options) {
  const lists = [];
  const lineAt = offset => file.getLineAndCharacterOfPosition(offset).line;

  function add(
    node,
    items,
    openKind,
    closeKind,
    rule
  ) {
    if (!items.length) return;
    const tokens = node.getChildren(file);
    const open = tokens.find(token => token.kind === openKind);
    const close = tokens.find(token => token.kind === closeKind);
    if (!open || !close) {
      if (ts.isArrowFunction(node) && items.length === 1) {
        const start = items[0].getStart(file);
        lists.push({ opening: start, end: items[0].end, bareArrow: true, breaks: [{ reportAt: start }], rule });
      }
      return;
    }

    const breaks = [];
    let previous = open.end;
    for (const item of items) {
      const start = item.getStart(file);
      if (lineAt(previous) === lineAt(start)) {
        const docStart = item.jsDoc?.[0]?.getStart(file);
        const editAt = docStart >= previous && lineAt(docStart) === lineAt(start) ? docStart : start;
        breaks.push({ editAt, reportAt: start, closing: false });
      }
      previous = item.end;
    }

    const end = close.getStart(file);
    if (lineAt(previous) === lineAt(end)) breaks.push({ editAt: end, reportAt: end, closing: true });
    if (breaks.length) lists.push({ opening: open.getStart(file), end, breaks, rule });
  }

  function inspectReturn(type) {
    if (!type) return;
    if (ts.isTupleTypeNode(type)) {
      if (type.elements.length >= options.minReturnTupleElements) {
        add(type, type.elements, OpenBracketToken, CloseBracketToken, tupleRule);
      }
      for (const element of type.elements) inspectReturn(element);
    } else if (
      ts.isParenthesizedTypeNode(type) || ts.isTypeOperatorNode(type) || ts.isNamedTupleMember(type) ||
      ts.isOptionalTypeNode(type) || ts.isRestTypeNode(type)
    ) {
      inspectReturn(type.type);
    } else if (ts.isTypeReferenceNode(type) && /^(Promise|PromiseLike)$/.test(type.typeName.getText(file))) {
      inspectReturn(type.typeArguments?.[0]);
    } else if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
      for (const member of type.types) inspectReturn(member);
    } else if (ts.isConditionalTypeNode(type)) {
      inspectReturn(type.trueType);
      inspectReturn(type.falseType);
    }
  }

  function visit(node) {
    if (ts.isFunctionLike(node)) {
      // TypeScript 的 this 形参只声明接收者类型，调用时不会占用一个实参位置。
      const receiver = node.parameters[0]?.name.getText(file) === "this";
      if (options.minParameters && node.parameters.length - Number(receiver) >= options.minParameters) {
        add(node, node.parameters, OpenParenToken, CloseParenToken, parameterRule);
      }
      if (options.minReturnTupleElements) inspectReturn(node.type);
    }
    if ((options.expandObjectTypes && ts.isTypeLiteralNode(node)) ||
        (options.expandInterfaces && ts.isInterfaceDeclaration(node))) {
      add(node, node.members, OpenBraceToken, CloseBraceToken, fieldRule);
    }
    ts.forEachChild(node, visit);
  }

  visit(file);
  return lists;
}

export function checkFrontend(
  path,
  source,
  options = defaultStyle.frontend
) {
  if (extname(path) === ".css") return [];
  const file = parse(path, source);
  if (file.parseDiagnostics.length) {
    return file.parseDiagnostics.map(problem => ({
      ...position(file, problem.start ?? 0),
      rule: "parse",
      message: ts.flattenDiagnosticMessageText(problem.messageText, " "),
    }));
  }
  return layoutLists(file, options)
    .flatMap(({ rule, breaks }) => breaks.map(({ reportAt }) => ({
      ...position(file, reportAt),
      rule: rule.id,
      message: rule.message,
    })))
    .sort((left, right) => left.line - right.line || left.column - right.column);
}

function applyLayout(
  path,
  source,
  eol,
  options
) {
  for (;;) {
    const file = parse(path, source);
    if (file.parseDiagnostics.length) return source;
    const lists = layoutLists(file, options).sort(
      (left, right) => left.opening - right.opening || right.end - left.end,
    );
    if (!lists.length) return source;
    const edits = [];
    let enclosedThrough = -1;
    for (const list of lists) {
      // 先展开外层，下轮解析得到的真实缩进再作为内层字段的基准。
      if (list.opening < enclosedThrough) continue;
      enclosedThrough = list.end;
      const line = position(file, list.opening).line - 1;
      const indent = source.slice(file.getLineStarts()[line]).match(/^[ \t]*/)[0];
      const deeper = indent + (indent.includes("\t") ? "\t" : "  ");
      if (list.bareArrow) {
        edits.push({ from: list.opening, to: list.opening, replacement: "(" + eol + deeper });
        edits.push({ from: list.end, to: list.end, replacement: eol + indent + ")" });
        continue;
      }
      for (const item of list.breaks) {
        let from = item.editAt;
        while (/[ \t]/.test(source[from - 1] ?? "")) from--;
        edits.push({ from, to: item.editAt, replacement: eol + (item.closing ? indent : deeper) });
      }
    }
    for (const edit of edits.sort((left, right) => right.from - left.from)) {
      source = source.slice(0, edit.from) + edit.replacement + source.slice(edit.to);
    }
  }
}

function width(
  source,
  maxWidth,
  tabWidth
) {
  let count = 0;
  let excess = 0;
  let offset = 0;
  let start;
  let end;
  for (const line of source.split("\n")) {
    const overflow = columns(line.replace(/\r$/, ""), tabWidth) - maxWidth;
    if (overflow > 0) {
      count++;
      excess += overflow;
      start ??= offset;
      end = offset + line.length;
    }
    offset += line.length + 1;
  }
  return { count, excess, start, end };
}

function improves(candidate, original) {
  return candidate.count < original.count || candidate.count === original.count && candidate.excess < original.excess;
}

function wrapLogical(path, source, eol, maxWidth, tabWidth) {
  const and = ts.SyntaxKind.AmpersandAmpersandToken;
  const or = ts.SyntaxKind.BarBarToken;
  for (;;) {
    const lines = source.split(/\r?\n/);
    const wide = lines.map(line => columns(line, tabWidth) > maxWidth);
    if (!wide.includes(true)) return source;

    const file = parse(path, source);
    const lineAt = offset => file.getLineAndCharacterOfPosition(offset).line;
    const groups = new Map();
    function visit(node) {
      if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken.kind;
        const parent = node.parent;
        const continuesOuter = ts.isBinaryExpression(parent) && parent.operatorToken.kind === operator &&
          parent.left === node;
        if ((operator === or || operator === and) && !continuesOuter) {
          const indent = lines[lineAt(node.getStart(file))].match(/^[ \t]*/)[0];
          const deeper = indent + (indent.includes("\t") ? "\t" : "  ");
          for (let branch = node; ts.isBinaryExpression(branch) && branch.operatorToken.kind === operator;
            branch = branch.left) {
            const to = branch.right.getStart(file);
            const line = lineAt(to);
            if (!wide[line] || lineAt(branch.operatorToken.end) !== line) continue;
            let group = groups.get(line);
            if (!group) {
              group = { node, edits: [] };
              groups.set(line, group);
            }
            if (group.node !== node || (operator === and && group.edits.length)) continue;
            let from = to;
            while (/[ \t]/.test(source[from - 1] ?? "")) from--;
            group.edits.push({ from, to, deeper });
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    const edits = [...groups.values()].flatMap(group => group.edits);
    if (!edits.length) return source;
    for (const { from, to, deeper } of edits.sort((left, right) => right.from - left.from)) {
      source = source.slice(0, from) + eol + deeper + source.slice(to);
    }
  }
}

export async function formatFrontend(
  path,
  source,
  { maxWidth = defaultStyle.maxWidth, tabWidth = defaultStyle.tabWidth, frontend = defaultStyle.frontend } = {}
) {
  const extension = extname(path);
  const css = extension === ".css";
  const parser = css ? "css" : /^\.[cm]?tsx?$/.test(extension) ? "typescript" : "babel";
  const endOfLine = source.includes("\r\n") ? "crlf" : "lf";
  const eol = endOfLine === "crlf" ? "\r\n" : "\n";
  if (!css && parse(path, source).parseDiagnostics.length) return source;

  const layout = value => css ? value :
    wrapLogical(path, applyLayout(path, value, eol, frontend), eol, maxWidth, tabWidth);
  let result = layout(source);
  const original = width(result, maxWidth, tabWidth);
  if (!original.count) return result;

  const options = {
    filepath: path,
    parser,
    endOfLine,
    printWidth: Math.max(20, maxWidth - 4),
    embeddedLanguageFormatting: "off",
  };
  let best = original;
  // 先只重排超宽行所在的语句。少数 JSX 和复杂类型只能靠完整语法树重新排版。
  const ranges = css ? [{}] : [{ rangeStart: original.start, rangeEnd: original.end }, {}];
  for (const range of ranges) {
    let printed;
    try {
      printed = await format(result, { ...options, ...range });
    } catch {
      // 对打印器不支持的语法保留已完成的布局，由行宽检查给出剩余位置。
      continue;
    }
    const candidate = layout(printed);
    const candidateWidth = width(candidate, maxWidth, tabWidth);
    if (improves(candidateWidth, best)) {
      result = candidate;
      best = candidateWidth;
    }
    if (!best.count) break;
  }
  return result;
}
