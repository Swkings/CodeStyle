# 代码格式与注释

以下示例使用 `codestyle.yaml` 的默认配置。见 [项目配置](README.md#项目配置)。

```yaml
# 默认 120 列，最小值为 40。超宽时尝试断行，仍超宽的行会产生行宽诊断。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
# 默认 []，自动发现源码。填写相对项目根目录的目录列表可限定扫描范围。
directories: []
# 默认 []，沿用默认扫描排除项。添加相对项目根目录的 glob 可追加排除路径。
ignore: []
```

行宽规则独立生效。

长条件按优先级和逻辑分支换行，优先保持一个分支内的条件相邻。保留原有运算顺序、短路行为和括号分组。
结构体及同类声明的字段缩进与对齐交给语言格式化器，例如 Go 使用 `gofmt`。
生成文件沿用项目原有的生成命令和配置。

日常改动可使用 `codestyle fmt --changed --with-lint`，依次执行项目原生工具的初步格式化、CodeStyle 排版和原生工具的只读检查。`--changed` 以文件为单位，选取已暂存、未暂存和未被 Git 忽略的新增源码，读取及写入工作区版本。工具配置见 [原生格式化与检查](README.md#原生格式化与检查)。

## 规范维护

仓库新增或修改规则时，同步更新对应的 `STYLE.md`。语言专用规则写入对应语言的指南，通用规则写入本页与适用的通用示例。每组示例旁附上对应的 YAML 配置片段，用 `#` 注释写明默认值、可选值和各自的作用。由源码注释或人工维护的规则在 YAML 片段中用 `#` 说明控制方式。

## 用注释跳过格式化

- `codestyle:ignore-file` 放在文件开头的独立注释中，跳过该文件的 CodeStyle 格式化和风格检查。
- `// no-cs` 保留紧随其后的完整语句或声明，包括跨行内容。Go、Java、JavaScript 和 TypeScript 使用 `//` 注释。Python 使用 `# no-cs`，CSS 使用 `/* no-cs */`。CSS 中的目标可以是一条声明、样式规则或 at-rule。

标记使用当前语言的注释语法并独占一行。标记和目标之间可以有空行或普通注释，遇到当前代码块的结束位置或文件末尾时停止查找。另一条语句与被保护内容共用结束行时，会移到新行继续格式化。工具无法安全格式化片段周围的代码时会保留源文件并报告位置。

这些标记适用于增量模式。使用 `--with-lint` 时，带局部保护区的文件仍执行项目的原生只读检查，写入式格式化由 CodeStyle 处理。

## 格式化示例

- [Go](examples/go/STYLE.md)
- [Java](examples/java/STYLE.md)
- [JavaScript](examples/javascript/STYLE.md)
- [TypeScript](examples/typescript/STYLE.md)
- [Python](examples/python/STYLE.md)
- [CSS](examples/css/STYLE.md)
- [通用示例（手动调整、中文注释与生成文件）](examples/shared/STYLE.md)
