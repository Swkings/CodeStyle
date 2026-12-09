# CSS 代码风格

[代码风格总览](../../STYLE.md)

## 超宽的样式声明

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
