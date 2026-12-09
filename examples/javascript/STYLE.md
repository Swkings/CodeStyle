# JavaScript 代码风格

[代码风格总览](../../STYLE.md)

## 形参达到 3 项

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
