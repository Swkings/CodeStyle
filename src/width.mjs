import { defaultStyle } from "./config.mjs";

export function columns(line, tabWidth) {
  let width = 0;
  for (const char of line) width += char === "\t" ? tabWidth : 1;
  return width;
}

export function checkWidth(
  source,
  maxWidth = defaultStyle.maxWidth,
  tabWidth = defaultStyle.tabWidth
) {
  const diagnostics = [];
  source.split(/\r\n|\n|\r/).forEach((line, index) => {
    const width = columns(line, tabWidth);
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
