import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { checkFrontend, formatFrontend } from "../src/frontend.mjs";

const rules = (path, source) => [...new Set(checkFrontend(path, source).map(diagnostic => diagnostic.rule))];

test("形参数量排除 this 并将解构视作一个参数", async () => {
  const short = "function f(this: Date, { a, b, c }: Record<string, number>, tail: number) {}\n";
  assert.deepEqual(rules("sample.ts", short), []);
  assert.equal(await formatFrontend("sample.ts", short), short);

  const source = "function f(this: Date, { a, b }: Record<string, number>, n: number, ...tail: number[]) {}\n";
  const formatted = [
    "function f(",
    "  this: Date,",
    "  { a, b }: Record<string, number>,",
    "  n: number,",
    "  ...tail: number[]",
    ") {}",
    "",
  ].join("\n");
  assert.deepEqual(rules("sample.ts", source), ["parameters"]);
  assert.equal(await formatFrontend("sample.ts", source), formatted);
  assert.deepEqual(checkFrontend("sample.ts", formatted), []);
});

test("函数类型、方法与匿名函数统一检查声明形参", async () => {
  const source = [
    "type Action = new (x: number, y: number, z: number) => void;",
    "interface Command { run(x: number, y: number, z: number): void; }",
    "const run = (x: number, y: number, z: number) => x + y + z;",
    "",
  ].join("\n");
  assert.deepEqual(rules("sample.ts", source), ["parameters", "type-fields"]);
  const formatted = await formatFrontend("sample.ts", source);
  assert.match(
    formatted,
    /interface Command \{\n  run\(\n    x: number,\n    y: number,\n    z: number\n  \): void;\n\}/,
  );
  assert.deepEqual(checkFrontend("sample.ts", formatted), []);
  assert.equal(await formatFrontend("sample.ts", formatted), formatted);
});

test("显式返回元组支持 Promise、只读、括号、联合和嵌套元组", async () => {
  const source = "declare function f(): Promise<(readonly [number, [string, string]]) | undefined>;\n";
  const formatted = await formatFrontend("sample.ts", source);
  assert.deepEqual(rules("sample.ts", source), ["return-tuple"]);
  assert.match(formatted, /readonly \[\n  number,\n  \[\n    string,\n    string\n  \]\n\]/);
  assert.deepEqual(checkFrontend("sample.ts", formatted), []);
  assert.deepEqual(checkFrontend("sample.ts", "declare function f(): [number];\n"), []);
  assert.deepEqual(checkFrontend("sample.ts", "type Coordinates = [number, number];\n"), []);
});

test("展开接口和嵌套对象类型时保留注释和行尾格式", async () => {
  const lines = [
    "interface Empty {}",
    "interface Row { /** 标签 */ name: string, child: { first: number; last: number }; }",
    "type RowKey = { key: string };",
    "",
  ];
  const source = lines.join("\r\n");
  const formatted = await formatFrontend("sample.ts", source);
  assert.ok(!/(?<!\r)\n/.test(formatted));
  assert.match(formatted, /child: \{\r\n    first: number;\r\n    last: number\r\n  \};/);
  assert.ok(formatted.includes("/** 标签 */"));
  assert.deepEqual(checkFrontend("sample.ts", formatted), []);
  assert.equal(await formatFrontend("sample.ts", formatted), formatted);
});

function evaluateJSX(source) {
  const { outputText } = ts.transpileModule(source, {
    fileName: "sample.tsx",
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "jsx" },
  });
  return Function(
    "jsx",
    outputText + "\nreturn content;",
  )((
    type,
    props,
    ...children
  ) => ({ type, props, children }));
}

test("超宽 JSX 断行保持文本、表达式与渲染属性的值", async () => {
  const alpha = "all data stays inside the attribute";
  const beta = "even if the JSX tag needs multiple lines";
  const source = `const content = <p alpha="${alpha}" beta="${beta}">Hello <b>{1 + 2}</b> world</p>;\n`;
  const formatted = await formatFrontend("sample.tsx", source, { maxWidth: 72 });
  assert.notEqual(formatted, source);
  assert.ok(formatted.split("\n").every((line) => line.length <= 72));
  assert.deepEqual(evaluateJSX(formatted), evaluateJSX(source));
  assert.equal(await formatFrontend("sample.tsx", formatted, { maxWidth: 72 }), formatted);
});

test("CSS 长声明只在语法允许的位置断行", async () => {
  const source =
    ".pane { color: var(--foreground); background-color: var(--background); border: 1px solid var(--line); }\n";
  const formatted = await formatFrontend("sample.css", source, { maxWidth: 72 });
  assert.notEqual(formatted, source);
  assert.match(formatted, /color: var\(--foreground\);\n  background-color: var\(--background\);/);
  assert.ok(formatted.split("\n").every((line) => line.length <= 72));
  assert.equal(await formatFrontend("sample.css", formatted, { maxWidth: 72 }), formatted);
});

test("解析错误提供坐标且不改写原文件", async () => {
  const source = "function f(a, ??, c) {}\n";
  const [diagnostic] = checkFrontend("sample.ts", source);
  assert.equal(diagnostic.rule, "parse");
  assert.equal(diagnostic.line, 1);
  assert.ok(diagnostic.column > 1);
  assert.equal(await formatFrontend("sample.ts", source), source);
});

test("重排语句时保留标记模板中的原始 HTML 字符", async () => {
  const raw = "<div>   <span>文本</span>     </div>";
  const source = "const result = veryLongFunctionName(firstLongArgument, secondLongArgument, html`" + raw + "`);\n";
  const output = await formatFrontend("sample.ts", source, { maxWidth: 72 });
  assert.notEqual(output, source);
  assert.ok(output.includes(raw));
});
