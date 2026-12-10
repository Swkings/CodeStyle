# TypeScript 代码风格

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

接口和对象类型的字段缩进与对齐使用项目格式化器，例如 Prettier。接入项目命令后，`codestyle fmt --changed --with-lint` 先对有变更的源码运行项目格式化器，再应用 CodeStyle，最后运行 ESLint 等只读检查。

生成的类型声明和客户端代码沿用项目原有的生成命令。带生成标记的文件会跳过格式化。

## 用注释跳过格式化

```yaml
# 源码注释 codestyle:ignore-file 跳过整个文件的 CodeStyle 格式化和检查。
# 源码注释 no-cs 保留下一条完整语句或声明的原排版。
```

整文件使用 `// codestyle:ignore-file`。独立注释 `// no-cs` 保留下一条完整声明，包含多行类型的全部字段。

```ts
// no-cs
type Token = {
  id: number;  text: string;
  type: "word" | "symbol";
};
```

## 形参达到 3 项

```yaml
frontend:
  # 默认 3。正整数指定触发逐项换行的形参数量。
  # false 关闭按数量触发的换行。
  minParameters: 3
```

`this` 接收者不计入，解构算一项。

**格式化前**

```ts
type Resize = (width: number, height: number, scale: number) => void;
type Offset = Record<"x" | "y", number>;

function move(this: CanvasRenderingContext2D, { x, y }: Offset, scale: number) {
  this.moveTo(x * scale, y * scale);
}

function draw(this: CanvasRenderingContext2D, { x, y }: Offset, scale: number, size: number) {
  this.fillRect(x * scale, y * scale, size, size);
}
```

**格式化后**

```ts
type Resize = (
  width: number,
  height: number,
  scale: number
) => void;
type Offset = Record<"x" | "y", number>;

function move(this: CanvasRenderingContext2D, { x, y }: Offset, scale: number) {
  this.moveTo(x * scale, y * scale);
}

function draw(
  this: CanvasRenderingContext2D,
  { x, y }: Offset,
  scale: number,
  size: number
) {
  this.fillRect(x * scale, y * scale, size, size);
}
```

## 显式返回元组达到 2 项

```yaml
frontend:
  # 默认 2。正整数指定触发逐项换行的显式返回元组元素数量。
  # false 关闭按数量触发的换行。
  minReturnTupleElements: 2
```

`readonly`、括号和 `Promise` 内的返回元组也适用。

**格式化前**

```ts
declare function locate(): [x: number, y: number];
declare function load(): Promise<(readonly [name: string, version: number])>;
```

**格式化后**

```ts
declare function locate(): [
  x: number,
  y: number
];
declare function load(): Promise<(readonly [
  name: string,
  version: number
])>;
```

## 接口逐成员换行

```yaml
frontend:
  # true 为默认值，逐项展开 TypeScript 接口成员。false 关闭这项展开规则。
  expandInterfaces: true
```

**格式化前**

```ts
interface Point { x: number; y: number; }
```

**格式化后**

```ts
interface Point {
  x: number;
  y: number;
}
```

## 对象类型逐字段换行

```yaml
frontend:
  # true 为默认值，逐项展开 TypeScript 对象类型的字段。false 关闭这项展开规则。
  expandObjectTypes: true
```

**格式化前**

```ts
type Bounds = { min: number; max: number; };
```

**格式化后**

```ts
type Bounds = {
  min: number;
  max: number;
};
```

## 超宽的逻辑表达式

```yaml
# 默认 120 列，最小值为 40。超宽时尝试按逻辑分支断行。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

优先在外层逻辑运算符处换行，保持同一分支内的判断相邻。分支仍超宽时再拆分，保留短路顺序和显式括号。条件语句和返回值中的逻辑表达式都适用。

**格式化前**

```ts
function canPublish(account: Account, review: Review): boolean {
  return account.identityVerificationComplete && account.hasAcceptedCurrentTermsOfService || review.approvedBySupervisor && review.hasValidAuditRecord;
}
```

**格式化后**

```ts
function canPublish(account: Account, review: Review): boolean {
  return account.identityVerificationComplete && account.hasAcceptedCurrentTermsOfService ||
    review.approvedBySupervisor && review.hasValidAuditRecord;
}
```

## 超宽的 JSX 属性

```yaml
# 默认 120 列，最小值为 40。JSX 所在行超宽时尝试展开属性。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

**格式化前**

```tsx
const preview = <ReportCard title="Monthly order activity and refunds" description="A breakdown of completed, pending, and cancelled orders" compact />;
```

**格式化后**

```tsx
const preview = (
  <ReportCard
    title="Monthly order activity and refunds"
    description="A breakdown of completed, pending, and cancelled orders"
    compact
  />
);
```
