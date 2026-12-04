# AIStyle

AIStyle 是独立的源码格式化 npm 包。它提供 CLI 和 Node API，可以在其他仓库检查或格式化 Go、TypeScript、JavaScript、Python 和 CSS。

规则来自 [UIDesign 的代码格式与注释约定](../UIDesign/AGENTS.md) 和 [`task style`](../UIDesign/Taskfile.yml)。
检查和修复范围见 [代码风格指南](STYLE.md)。

## 安装

工具需要 Node.js 22.20+ 或 24+。处理 Go 和 Python 文件时，分别需要 Go 1.27.3+ 和 Python 3。
第一次运行 Go 检查时，Go 可能需要下载宽度和布局助手依赖的模块。

在本仓库打包，再在目标项目安装。下面的路径以两个项目同处一个目录为例。

```sh
cd CodeStyle
npm ci
npm pack
cd ../your-project
npm install --save-dev ../CodeStyle/aistyle-format-0.1.0.tgz
npm exec -- aistyle check
npm exec -- aistyle format
```

直接从工具仓库运行也可以，适合同时维护多个相邻项目。

```sh
node ../CodeStyle/bin/aistyle.mjs check --root .
node ../CodeStyle/bin/aistyle.mjs format --root . internal/service frontend/src
```

`check` 只读。 `format` 写回可以安全调整的文件，再报告其余问题。退出码 0 表示无问题，1 表示存在诊断，2 表示命令或环境错误。
可以指定一个或多个文件、目录。加上 `--json` 可读取扫描数、修改列表和带文件位置的诊断。

## 项目配置

项目根目录可以放置 `.aistyle.json`，也可用 `--config` 指定其他文件。配置中的 glob 相对项目根目录匹配。

```json
{
  "maxWidth": 120,
  "ignore": ["frontend/bindings/**", "build/ios/xcode/**", "assets/vendor/**"]
}
```

默认跳过依赖目录、常见缓存和构建输出、生成头标记及压缩文件。手写的构建工具可以留在检查范围。
工具会检查构建标签不同的 Go 文件。项目包可解析时也用 Go 类型信息识别省略类型名的结构体字面量。

Go 项目可先用 golangci-lint 做常规格式化，再应用声明布局和行宽，最后运行项目的 lint 命令。

```sh
golangci-lint fmt ./...
npm exec -- aistyle format
golangci-lint run ./...
npm exec -- aistyle check
```

Node API 返回 `{ scanned, changed, diagnostics }`。诊断含 `path`、`line`、`column`、`rule` 和 `message`。

```js
import { checkProject, formatProject } from "aistyle-format";

await formatProject({ root: ".", paths: ["internal/service"] });
const result = await checkProject({ root: "." });
if (result.diagnostics.length) process.exitCode = 1;
```

运行 `npm test` 可验证各语言适配器及外部项目用例。
