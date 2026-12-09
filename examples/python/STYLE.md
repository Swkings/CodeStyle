# Python 代码风格

[代码风格总览](../../STYLE.md)

## 形参达到 3 项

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
