# CodeStyle

CodeStyle 是独立的源码格式化 npm 包 `aistyle-format`，提供 CLI 和 Node API，可检查或格式化 Go、TypeScript、JavaScript、Python 和 CSS。

默认规则和修复范围见 [代码风格指南](STYLE.md)。

## 安装

工具需要 Node.js 22.20+ 或 24+。处理 Go 和 Python 文件时，分别需要 Go 1.27.3+ 和 Python 3。
第一次运行 Go 检查时，Go 可能需要下载宽度和布局助手依赖的模块。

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
```

`maxWidth` 至少 40 列，`tabWidth` 指行宽计算时一个制表符占的列数。
各 `min` 值指定触发逐项换行的数量，设为 `false` 可关闭对应的声明规则。
启用时 `go.minResults` 至少为 2，因为 Go 的常规格式化会收起单个无名返回值的括号。
`expand` 开关分别控制声明或字面量的逐字段展开。
关闭声明规则后，超宽行仍可按行宽规则断行。中文业务注释由作者和审查者维护。

默认只处理支持的源码类型，跳过依赖、缓存、编辑器配置目录、带生成标记的源码和压缩或打包产物。
Git 项目扫描已跟踪文件和未被 Git 忽略的新文件，其中 `build`、`out` 和 `target` 只扫描已跟踪的源码。
普通目录跳过这些输出目录以及其中独立的 Git 仓库。

`directories` 接受相对于项目根目录的目录路径列表。留空时自动发现项目源码，填写后只扫描指定目录。
命令行指定路径会与目录列表取交集，`ignore` 和默认排除规则仍然生效。

工具会检查构建标签不同的 Go 文件。项目包可解析时也用 Go 类型信息识别省略类型名的结构体字面量。

Go 项目可先用 golangci-lint 做常规格式化，再应用声明布局和行宽，最后运行项目的 lint 命令。

```sh
golangci-lint fmt ./...
codestyle format .
golangci-lint run ./...
codestyle lint .
```

Node API 返回 `{ scanned, changed, diagnostics }`。诊断含 `path`、`line`、`column`、`rule` 和 `message`。

```js
import { checkProject, formatProject } from "aistyle-format";

await formatProject({ root: ".", paths: ["internal/service"] });
const result = await checkProject({ root: "." });
if (result.diagnostics.length) process.exitCode = 1;
```

运行 `npm test` 可验证各语言适配器及外部项目用例。
