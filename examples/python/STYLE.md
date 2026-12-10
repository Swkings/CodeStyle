# Python 代码风格

[代码风格总览](../../STYLE.md)

## 格式化、检查与生成文件

```yaml
lint:
  python:
    # 默认 []，跳过预格式化。填写命令和参数数组可启用该步骤。
    # 命令从标准输入读取源码并将格式化结果写到标准输出。
    format: []
    # 默认 []，跳过原生只读检查。填写命令和参数数组可启用该步骤。
    # {file} 和 {dir} 分别传入目标文件和目录。
    check: []
# 默认 []，沿用默认扫描排除项。添加相对项目根目录的 glob 可排除生成路径。
ignore: []
```

类字段的缩进与对齐使用项目格式化器，例如 Ruff。接入项目命令后，用 `codestyle fmt --changed --with-lint` 对有变更的源码依次运行 `ruff format`、CodeStyle 和 `ruff check`，或使用项目配置的等效工具。

生成的 Python 文件使用项目原有的生成命令更新。带生成标记的文件会跳过格式化。

## 用注释跳过格式化

```yaml
# 源码注释 codestyle:ignore-file 跳过整个文件的 CodeStyle 格式化和检查。
# 源码注释 no-cs 保留下一条完整语句或声明的原排版。
```

整文件使用 `# codestyle:ignore-file`。独立注释 `# no-cs` 保留下一条完整语句。对带装饰器的函数或类，装饰器和声明体一起保留。

```python
# no-cs
@staticmethod
def pack(a, b, c):
    return (
        a,   b,   c,
    )
```

## 形参达到 3 项

```yaml
python:
  # 默认 3。正整数指定触发逐项换行的形参数量。
  # false 关闭按数量触发的换行。
  minParameters: 3
```

`def` 和 `async def` 都适用。直接定义在类中的方法，首个 `self` 或 `cls` 不计入。

**格式化前**

```python
def area(width, height, scale):
    return width * height * scale


class ImageStore:
    def key(self, bucket, name):
        return f"{bucket}/{name}"

    async def fetch(self, bucket, name, timeout):
        return await read_image(self.key(bucket, name), timeout)
```

**格式化后**

```python
def area(
    width,
    height,
    scale
):
    return width * height * scale


class ImageStore:
    def key(self, bucket, name):
        return f"{bucket}/{name}"

    async def fetch(
        self,
        bucket,
        name,
        timeout
    ):
        return await read_image(self.key(bucket, name), timeout)
```

## 超宽的集合

```yaml
# 默认 120 列，最小值为 40。单行集合超宽时尝试逐项展开。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

**格式化前**

```python
labels = {"pending_review": "Orders waiting for manual review", "refunded": "Orders with a refund issued", "fulfilled": "Orders shipped to the customer"}
```

**格式化后**

```python
labels = {
    "pending_review": "Orders waiting for manual review",
    "refunded": "Orders with a refund issued",
    "fulfilled": "Orders shipped to the customer"
}
```

## 超宽的逻辑表达式

```yaml
# 默认 120 列，最小值为 40。超宽时尝试按逻辑分支断行。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

优先在外层 `or` 或 `and` 处换行，分支内紧密关联的判断保持相邻。需要续行时用括号包裹跨行表达式，保留原有逻辑分组和短路顺序。

**格式化前**

```python
if account.identity_verification_complete and account.has_accepted_current_terms_of_service or review.approved_by_supervisor and review.has_valid_audit_record:
    publish()
```

**格式化后**

```python
if (
    account.identity_verification_complete and account.has_accepted_current_terms_of_service
    or review.approved_by_supervisor and review.has_valid_audit_record
):
    publish()
```
