# CodeStyle

CodeStyle 是独立的源码格式化 npm 包 `aistyle-format`，提供 CLI 和 Node API，可检查或格式化 Go、Java、TypeScript、JavaScript、Python 和 CSS。

默认规则和修复范围见 [代码风格指南](STYLE.md)。

## 安装

工具需要 Node.js 22.20+ 或 24+。处理 Go、Java 和 Python 文件时，分别需要 Go 1.27.3+、JDK 21+ 和 Python 3。
第一次运行 Go 检查时，Go 可能需要下载宽度和布局助手依赖的模块。
Java 适配器通过 JDK 解析源码，可直接处理源码和测试文件。Java 示例见 [Java 代码风格](examples/java/STYLE.md)。

打包并全局安装后，可以在其他项目目录直接运行 `codestyle`。

```sh
cd CodeStyle
npm ci
npm pack
npm install --global ./aistyle-format-0.5.0.tgz
cd ../your-project
codestyle init
codestyle lint .
codestyle format .
```

只安装在项目中时，可以通过 npm 调用。

```sh
npm install --save-dev ../CodeStyle/aistyle-format-0.5.0.tgz
npm exec -- codestyle init
npm exec -- codestyle lint .
```

`codestyle lint` 只读检查。加 `--fix` 或改用 `codestyle format` 可写回能安全调整的格式，并报告其余问题。
可以指定一个或多个文件或目录。省略路径时按项目配置扫描。
`fmt` 和 `check` 分别是 `format` 和 `lint` 的别名。
退出码 0 表示无问题，1 表示存在诊断，2 表示命令或环境错误。
加上 `--json` 可读取扫描数、修改列表和带文件位置的诊断。

## 增量格式化

```sh
codestyle fmt --changed
codestyle fmt --changed --with-lint
codestyle lint --changed --with-lint
```

`--changed` 处理 Git 工作区中已暂存、未暂存及未被 Git 忽略的新文件。格式化粒度为文件，读取和写入工作区版本，Git 暂存区由原有的提交流程维护。
可追加文件或目录缩小范围，例如 `codestyle fmt --changed internal/order`。项目的 `directories`、`ignore` 和生成文件过滤仍适用。
工作区没有变更时扫描数为 0。新仓库可在首次提交前使用该选项。

需要保留某个文件或片段的原排版时，可以使用 [跳过格式化的注释](STYLE.md#用注释跳过格式化)。

## 原生格式化与检查

`--with-lint` 按「原生工具初步格式化 → CodeStyle 布局 → 原生工具只读检查」的顺序执行。
`codestyle lint --with-lint` 执行只读检查，`lint --fix --with-lint` 运行完整流程。

Go 默认查找源文件所在目录至项目根目录之间最近的 `.golangci.yml` 或 `.golangci.yaml`。使用 v2 配置时，`golangci-lint fmt` 仅通过标准输入处理选中的文件，最后用 `golangci-lint run` 检查相关包。使用 v1 配置时，初步格式化使用 Go 内置的 `gofmt`，检查使用与项目配置匹配的 v1 `golangci-lint`。Go 结构体字段的列对齐由 `gofmt` 完成。

Java、Python、前端和 CSS 可在 `codestyle.yaml` 中接入项目安装的工具。Java 使用 `lint.java.format` 和 `lint.java.check`。以下配置适用于使用 Ruff、Prettier、ESLint 和 Stylelint 的项目。

```yaml
lint:
  python:
    format: [ruff, format, --stdin-filename, "{file}", "-"]
    check: [ruff, check, "{file}"]
  frontend:
    format: [npx, --no-install, prettier, --stdin-filepath, "{file}"]
    check: [npx, --no-install, eslint, "{file}"]
  css:
    format: [npx, --no-install, prettier, --stdin-filepath, "{file}"]
    check: [npx, --no-install, stylelint, "{file}"]
```

自定义命令从项目根目录启动。参数中的 `{file}` 和 `{dir}` 分别展开为选中文件和所在目录的相对路径。
`format` 命令从标准输入读取单个文件并将完整源码输出到标准输出。`check` 命令使用只读参数，退出码 1 表示发现问题。
也可用 `lint.go` 指定项目自己的 Go 工具链，例如在 v1 项目接入 `goimports`。

## 项目配置

`codestyle init` 在当前目录生成包含全部默认值和逐项中文注释的 `codestyle.yaml`。也可运行 `codestyle init 目录`。
如果目标文件已存在，初始化会跳过。检查和格式化读取项目根目录的 `codestyle.yaml`。
无配置文件、空 YAML 和省略的配置项均沿用下列默认规则。配置中的 glob 相对项目根目录匹配。

```yaml
maxWidth: 120
tabWidth: 4
directories: []  # 例如 ["frontend/src", "internal"]
ignore: []  # 例如 ["frontend/bindings/**", "build/ios/xcode/**"]

go:
  minParameters: 3
  minResults: 2
  expandStructFields: true
  expandStructLiterals: true

frontend:  # TypeScript 和 JavaScript 的声明布局
  minParameters: 3
  minReturnTupleElements: 2
  expandInterfaces: true
  expandObjectTypes: true

python:
  minParameters: 3

java:
  minParameters: 3
  minArguments: 3
  sortImports: true
  blankLineAfterTypeOpening: true
  annotationsOnOwnLine: true
  indentWidth: 4
  continuationIndent: 8
```

`maxWidth` 至少 40 列，`tabWidth` 指行宽计算时一个制表符占的列数。
各 `min` 值指定触发逐项换行的数量，设为 `false` 可关闭对应的数量规则。
启用时 `go.minResults` 至少为 2，因为 Go 的常规格式化会收起单个无名返回值的括号。
`expand` 开关分别控制声明或字面量的逐字段展开。
行宽规则独立生效。中文业务注释由作者和审查者维护。

默认只处理支持的源码类型，跳过依赖、缓存、编辑器配置目录、带生成标记的源码和压缩或打包产物。生成文件使用项目原有生成命令更新，生成目录可通过 `ignore` 补充。
Git 项目扫描已跟踪文件和未被 Git 忽略的新文件，其中 `build`、`out` 和 `target` 只扫描已跟踪的源码。
普通目录跳过这些输出目录以及其中独立的 Git 仓库。

`directories` 接受相对于项目根目录的目录路径列表。留空时自动发现项目源码，填写后只扫描指定目录。
命令行指定路径会与目录列表取交集，`ignore` 和默认排除规则仍然生效。

工具会检查构建标签不同的 Go 文件。项目包可解析时也用 Go 类型信息识别省略类型名的结构体字面量。

Node API 返回 `{ scanned, changed, diagnostics }`。诊断含 `path`、`line`、`column`、`rule` 和 `message`。

```js
import { checkProject, formatProject } from "aistyle-format";

await formatProject({ root: ".", paths: ["internal/service"], changed: true, withLint: true });
const result = await checkProject({ root: "." });
if (result.diagnostics.length) process.exitCode = 1;
```

运行 `npm test` 可验证各语言适配器及外部项目用例。
