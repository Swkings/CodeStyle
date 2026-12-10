# JavaScript 代码风格

[代码风格总览](../../STYLE.md)

## 格式化、检查与生成文件

```yaml
lint:
  frontend:
    # 默认 []，跳过预格式化。填写命令和参数数组可启用该步骤。
    # 命令从标准输入读取源码并将格式化结果写到标准输出。
    format: []
    # 默认 []，跳过原生只读检查。填写命令和参数数组可启用该步骤。
    # {file} 和 {dir} 分别传入目标文件和目录。
    check: []
# 默认 []，沿用默认扫描排除项。添加相对项目根目录的 glob 可排除生成路径。
ignore: []
```

对象字段的缩进与对齐使用项目格式化器，例如 Prettier。接入项目命令后，`codestyle fmt --changed --with-lint` 先对有变更的源码运行项目格式化器，再应用 CodeStyle，最后运行 ESLint 等只读检查。

生成的 JavaScript 文件使用项目原有的生成命令更新。带生成标记的文件会跳过格式化。

## 用注释跳过格式化

```yaml
# 源码注释 codestyle:ignore-file 跳过整个文件的 CodeStyle 格式化和检查。
# 源码注释 no-cs 保留下一条完整语句或声明的原排版。
```

整文件使用 `// codestyle:ignore-file`。独立注释 `// no-cs` 保留下一条完整语句，包括跨行的变量声明。

```js
// no-cs
const pack = (a, b, c) => [
  a,     b,     c,
];
```

## 形参达到 3 项

```yaml
frontend:
  # 默认 3。正整数指定触发逐项换行的形参数量。
  # false 关闭按数量触发的换行。
  minParameters: 3
```

函数、方法和匿名函数都使用相同的布局。

**格式化前**

```js
function sum(a, b, c) {
  return a + b + c;
}

const calculator = {
  sum(a, b, c) {
    return a + b + c;
  },
};

const multiply = (a, b, c) => a * b * c;
```

**格式化后**

```js
function sum(
  a,
  b,
  c
) {
  return a + b + c;
}

const calculator = {
  sum(
    a,
    b,
    c
  ) {
    return a + b + c;
  },
};

const multiply = (
  a,
  b,
  c
) => a * b * c;
```

## 超宽的函数调用

```yaml
# 默认 120 列，最小值为 40。调用所在行超宽时尝试展开实参。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

**格式化前**

```js
const report = buildReport(completedOrdersForCurrentMonth, cancelledOrdersForCurrentMonth, refundedOrdersForCurrentMonth, pendingOrdersForCurrentMonth);
```

**格式化后**

```js
const report = buildReport(
  completedOrdersForCurrentMonth,
  cancelledOrdersForCurrentMonth,
  refundedOrdersForCurrentMonth,
  pendingOrdersForCurrentMonth,
);
```

## 超宽的逻辑表达式

```yaml
# 默认 120 列，最小值为 40。超宽时尝试按逻辑分支断行。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

在外层逻辑运算符处换行。混合使用 `&&` 和 `||` 时，先拆分同一层的 `||` 分支，分支仍超宽时再按其内部条件换行。保留短路顺序和显式括号。

**格式化前**

```js
if (account.identityVerificationComplete && account.hasAcceptedCurrentTermsOfService || review.approvedBySupervisor && review.hasValidAuditRecord) {
  publish();
}
```

**格式化后**

```js
if (account.identityVerificationComplete && account.hasAcceptedCurrentTermsOfService ||
  review.approvedBySupervisor && review.hasValidAuditRecord) {
  publish();
}
```
