import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { parseDocument } from "yaml";

const configNames = [".aistyle.yaml", ".aistyle.yml", ".aistyle.json"];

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

const normalizeConfig = group({
  maxWidth: integer(120, 40),
  tabWidth: integer(4, 1),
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
});

export const defaultStyle = normalizeConfig();

function parseConfig(path, text) {
  if (!/^\.ya?ml$/i.test(extname(path))) return JSON.parse(text);
  const document = parseDocument(text);
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw problem;
  return document.toJS() ?? {};
}

export async function readProjectConfig(root, configFile) {
  const names = configFile === undefined ? configNames : [configFile];
  for (const name of names) {
    const path = resolve(root, name);
    try {
      return normalizeConfig(parseConfig(path, await readFile(path, "utf8")));
    } catch (error) {
      if (configFile === undefined && error.code === "ENOENT") continue;
      throw new Error(`${path}: ${error.message}`, { cause: error });
    }
  }
  return defaultStyle;
}
