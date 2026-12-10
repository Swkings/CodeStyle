# CSS 代码风格

[代码风格总览](../../STYLE.md)

## 格式化、检查与生成文件

```yaml
lint:
  css:
    # 默认 []，跳过预格式化。填写命令和参数数组可启用该步骤。
    # 命令从标准输入读取源码并将格式化结果写到标准输出。
    format: []
    # 默认 []，跳过原生只读检查。填写命令和参数数组可启用该步骤。
    # {file} 和 {dir} 分别传入目标文件和目录。
    check: []
# 默认 []，沿用默认扫描排除项。添加相对项目根目录的 glob 可排除生成路径。
ignore: []
```

样式声明和查询的缩进使用项目格式化器，例如 Prettier。接入项目命令后，`codestyle fmt --changed --with-lint` 先对有变更的样式运行项目格式化器，再应用 CodeStyle，最后运行 Stylelint 等只读检查。

生成的样式文件使用项目原有的构建命令更新。带生成标记的文件和压缩产物会跳过格式化。

## 用注释跳过格式化

```yaml
# 源码注释 codestyle:ignore-file 跳过整个文件的 CodeStyle 格式化和检查。
# 源码注释 no-cs 保留下一条完整语句或声明的原排版。
```

整文件使用 `/* codestyle:ignore-file */`。独立注释 `/* no-cs */` 保护下一条声明或规则。下面的媒体查询及其中的规则会一起保留。

```css
/* no-cs */
@media (min-width: 72rem) {
  .token { color: var(--accent);  border-color: currentcolor; }
}
```

## 超宽的样式声明

```yaml
# 默认 120 列，最小值为 40。样式声明所在行超宽时尝试重排。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

**格式化前**

```css
.report-card { color: var(--report-text-color); background-color: var(--report-panel-background); border: 1px solid var(--report-panel-border); }
```

**格式化后**

```css
.report-card {
  color: var(--report-text-color);
  background-color: var(--report-panel-background);
  border: 1px solid var(--report-panel-border);
}
```

## 超宽的媒体查询

```yaml
# 默认 120 列，最小值为 40。媒体查询所在行超宽时尝试按查询分支断行。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

逗号分隔的多个查询按分支换行。同一查询内由 `and` 连接的条件在宽度允许时保持相邻。

**格式化前**

```css
@media (min-width: 72rem) and (prefers-reduced-motion: no-preference), (min-width: 96rem) and (hover: hover) and (pointer: fine) {
  .report-card {
    padding: 2rem;
  }
}
```

**格式化后**

```css
@media (min-width: 72rem) and (prefers-reduced-motion: no-preference),
  (min-width: 96rem) and (hover: hover) and (pointer: fine) {
  .report-card {
    padding: 2rem;
  }
}
```
