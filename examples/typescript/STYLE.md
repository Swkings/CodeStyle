# TypeScript 代码风格

[代码风格总览](../../STYLE.md)

## 形参达到 3 项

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

## 超宽的 JSX 属性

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
