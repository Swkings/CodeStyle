import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { Document, isMap, parseDocument } from "yaml";

const configName = "codestyle.yaml";
const descriptions = {
  maxWidth: "手写源码的最大行宽，单位为列，最小为 40。",
  tabWidth: "计算行宽时一个制表符占用的列数。",
  directories: "只扫描列出的项目相对目录。留空时自动发现项目源码。",
  ignore: "相对项目根目录的排除路径。支持 glob，例如 \"frontend/bindings/**\"。",
  go: "Go 签名与结构体布局。",
  "go.minParameters": "达到此形参数量时逐项换行。方法接收者不计，false 关闭规则。",
  "go.minResults": "达到此返回值数量时逐项换行。最小为 2，false 关闭规则。",
  "go.expandStructFields": "将非空结构体声明的字段逐项展开。",
  "go.expandStructLiterals": "将非空结构体字面量的字段值逐项展开。",
  frontend: "TypeScript 和 JavaScript 的声明布局。",
  "frontend.minParameters": "达到此形参数量时逐项换行。解构算一项，this 接收者不计，false 关闭规则。",
  "frontend.minReturnTupleElements": "显式返回元组达到此元素数量时逐项换行。false 关闭规则。",
  "frontend.expandInterfaces": "将 TypeScript 接口的成员逐项展开。",
  "frontend.expandObjectTypes": "将 TypeScript 对象类型的字段逐项展开。",
  python: "Python 函数与方法的形参布局。",
  "python.minParameters": "达到此形参数量时逐项换行。方法首个 self 或 cls 不计，false 关闭规则。",
  java: "Java 导入、类型、注解与参数布局。",
  "java.minParameters": "方法、构造器形参或 record 组件达到此数量时逐项换行。false 关闭规则。",
  "java.minArguments": "方法或构造器的实参达到此数量时逐项换行。false 关闭规则。",
  "java.sortImports": "项目和第三方、java/javax、静态导入依次分组并分别排序。",
  "java.blankLineAfterTypeOpening": "非空的顶层类型在开花括号后留一个空行。",
  "java.annotationsOnOwnLine": "在类型、字段、方法和构造器声明前将前置注解逐项另起一行。",
  "java.indentWidth": "Java 代码块每层缩进的空格数。",
  "java.continuationIndent": "Java 参数列表和超宽逻辑表达式的续行缩进空格数。",
  lint: "通过 --with-lint 启用的项目原生格式化与检查命令。",
};

function integer(fallback, minimum) {
  return (value = fallback, key) => {
    if (!Number.isSafeInteger(value) || value < minimum) {
      throw new Error(`${key} 必须是大于等于 ${minimum} 的整数。`);
    }
    return value;
  };
}

function threshold(fallback, minimum = 1) {
  const validate = integer(fallback, minimum);
  return (value, key) => value === false ? 0 : validate(value, key);
}

function boolean(value = true, key) {
  if (typeof value !== "boolean") throw new Error(`${key} 必须是 true 或 false。`);
  return value;
}

function patterns(value = [], key) {
  if (!Array.isArray(value) || value.some(pattern => typeof pattern !== "string" || !pattern)) {
    throw new Error(`${key} 必须是非空 glob 字符串的数组。`);
  }
  return value;
}

function directories(value = [], key) {
  if (!Array.isArray(value) || value.some(path => typeof path !== "string" || !path.trim() || isAbsolute(path))) {
    throw new Error(`${key} 必须是项目相对目录的列表。`);
  }
  return value;
}

function command(value = [], key) {
  if (!Array.isArray(value) || value.some(arg => typeof arg !== "string" || !arg)) {
    throw new Error(`${key} 必须是命令及其参数组成的字符串数组。`);
  }
  return value;
}

function group(fields) {
  return (value = {}, parent = "") => {
    if (!value || Array.isArray(value) || typeof value !== "object") {
      throw new Error(`${parent || "配置"}必须是映射。`);
    }
    const qualify = key => parent ? `${parent}.${key}` : key;
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key)) throw new Error(`未知配置项 ${qualify(key)}。`);
    }
    return Object.fromEntries(Object.entries(fields).map(([key, validate]) =>
      [key, validate(value[key], qualify(key))]));
  };
}

const lintCommands = group({ format: command, check: command });
for (const language of ["go", "frontend", "python", "css", "java"]) {
  descriptions[`lint.${language}`] = `${language} 文件使用的原生命令。`;
  descriptions[`lint.${language}.format`] = "初步格式化命令，从标准输入读取文件并向标准输出返回格式化结果。";
  descriptions[`lint.${language}.check`] = "格式化后的只读检查命令，可用 {file} 或 {dir} 传入目标。";
}

const normalizeConfig = group({
  maxWidth: integer(120, 40),
  tabWidth: integer(4, 1),
  directories,
  ignore: patterns,
  go: group({
    minParameters: threshold(3),
    minResults: threshold(2, 2),
    expandStructFields: boolean,
    expandStructLiterals: boolean,
  }),
  frontend: group({
    minParameters: threshold(3),
    minReturnTupleElements: threshold(2),
    expandInterfaces: boolean,
    expandObjectTypes: boolean,
  }),
  python: group({
    minParameters: threshold(3),
  }),
  java: group({
    minParameters: threshold(3),
    minArguments: threshold(3),
    sortImports: boolean,
    blankLineAfterTypeOpening: boolean,
    annotationsOnOwnLine: boolean,
    indentWidth: integer(4, 1),
    continuationIndent: integer(8, 1),
  }),
  lint: group({ go: lintCommands, frontend: lintCommands, python: lintCommands, css: lintCommands, java: lintCommands }),
});

export const defaultStyle = normalizeConfig();

function annotateConfig(map, prefix = "") {
  for (const { key, value } of map.items) {
    const name = prefix + key.value;
    key.commentBefore = " " + descriptions[name];
    if (isMap(value)) {
      key.spaceBefore = true;
      annotateConfig(value, name + ".");
    }
  }
}

export async function initProjectConfig(root = ".") {
  const path = resolve(root, configName);
  const document = new Document(defaultStyle);
  document.commentBefore = " CodeStyle 默认风格配置。省略的配置项沿用工具默认值。";
  annotateConfig(document.contents);
  try {
    // 独占创建让同时执行的 init 只写入一次。
    await writeFile(path, document.toString(), { flag: "wx" });
    return { path, created: true };
  } catch (error) {
    if (error.code === "EEXIST") return { path, created: false };
    throw error;
  }
}

export async function readProjectConfig(root) {
  const path = resolve(root, configName);
  try {
    const document = parseDocument(await readFile(path, "utf8"));
    const problem = document.errors[0] ?? document.warnings[0];
    if (problem) throw problem;
    return normalizeConfig(document.toJS() ?? {});
  } catch (error) {
    if (error.code === "ENOENT") return defaultStyle;
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
}
