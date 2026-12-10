# Go 代码风格

[代码风格总览](../../STYLE.md)

## 格式化、检查与生成文件

```yaml
lint:
  # 两项均为默认值 [] 时，从源码目录向上查找最近的 .golangci.yml 或 .golangci.yaml，查找到项目根目录为止。
  # 填写任一命令后使用自定义配置，值为 [] 的步骤跳过。
  go:
    # 填写原生预格式化命令和参数数组。
    # 命令从标准输入读取源码并将格式化结果写到标准输出。
    format: []
    # 填写原生只读检查命令和参数数组。
    # {file} 和 {dir} 分别传入目标文件和目录。
    check: []
# 默认 []，沿用默认扫描排除项。添加相对项目根目录的 glob 可排除生成路径。
ignore: []
```

使用 `codestyle fmt --changed --with-lint` 格式化有变更的 Go 文件。v2 项目先运行配置中的格式化器，再应用 CodeStyle，最后对相关包运行 `golangci-lint run`。v1 项目先使用 `gofmt`，最后使用与项目配置匹配的 v1 `golangci-lint`。

生成的 Go 源码沿用项目原有的生成方式，例如仓库已配置的 `go generate`。带生成标记的文件会跳过格式化。

## 用注释跳过格式化

```yaml
# 源码注释 codestyle:ignore-file 跳过整个文件的 CodeStyle 格式化和检查。
# 源码注释 no-cs 保留下一条完整语句或声明的原排版。
```

整文件使用 `// codestyle:ignore-file`。独立注释 `// no-cs` 跳过下一条完整语句或声明。下面的函数签名和函数体会一并保留。

```go
// no-cs
func pack(x, y, z int) [3]int {
	return [3]int{
		x,   y,   z,
	}
}
```

## 形参达到 3 项

```yaml
go:
  # 默认 3。正整数指定触发逐项换行的形参数量。
  # false 关闭按数量触发的换行。
  minParameters: 3
```

共享类型的名称分别计数，方法接收者不计入。

**格式化前**

```go
func (p Point) IsAt(x, y int) bool {
	return p.X == x && p.Y == y
}

func (p Point) MoveWithin(dx, dy, limit int) bool {
	return p.X+dx <= limit && p.Y+dy <= limit
}

type Predicate func(x, y, z int) bool

var inBounds = func(x, y, z int) bool {
	return x >= 0 && y >= 0 && z >= 0
}
```

**格式化后**

```go
func (p Point) IsAt(x, y int) bool {
	return p.X == x && p.Y == y
}

func (p Point) MoveWithin(
	dx,
	dy,
	limit int,
) bool {
	return p.X+dx <= limit && p.Y+dy <= limit
}

type Predicate func(
	x,
	y,
	z int,
) bool

var inBounds = func(
	x,
	y,
	z int,
) bool {
	return x >= 0 && y >= 0 && z >= 0
}
```

## 返回值达到 2 项

```yaml
go:
  # 默认 2。大于等于 2 的整数指定触发逐项换行的返回值数量。
  # false 关闭按数量触发的换行。
  minResults: 2
```

普通返回值和命名返回值均逐项换行。

**格式化前**

```go
type Lookup func(key string) (string, error)

func bounds() (min, max int) {
	return 0, 100
}
```

**格式化后**

```go
type Lookup func(key string) (
	string,
	error,
)

func bounds() (
	min,
	max int,
) {
	return 0, 100
}
```

## 非空结构体声明

```yaml
go:
  # true 为默认值，逐项展开非空结构体声明的字段。false 关闭这项展开规则。
  expandStructFields: true
```

字段布局展开后，由 `gofmt` 统一对齐类型、标签和行尾注释。

**格式化前**

```go
type Point struct { X int; Elevation float64 }
```

**格式化后**

```go
type Point struct {
	X         int
	Elevation float64
}
```

## 非空结构体字面量

```yaml
go:
  # true 为默认值，逐项展开非空结构体字面量的字段值。false 关闭这项展开规则。
  expandStructLiterals: true
```

匿名结构体和省略类型名的结构体元素也逐字段展开。普通数组和映射可保持紧凑。

**格式化前**

```go
var origin = Point{X: 0, Y: 0}
var points = []Point{{X: 1, Y: 2}}
var defaultBounds = struct { Min int; Max int }{Min: 0, Max: 100}
var steps = [...]int{1, 2, 3}
var limits = map[string]int{"min": 0, "max": 100}
```

**格式化后**

```go
var origin = Point{
	X: 0,
	Y: 0,
}
var points = []Point{{
	X: 1,
	Y: 2,
}}
var defaultBounds = struct {
	Min int
	Max int
}{
	Min: 0,
	Max: 100,
}
var steps = [...]int{1, 2, 3}
var limits = map[string]int{"min": 0, "max": 100}
```

## 超宽的逻辑表达式

```yaml
# 默认 120 列，最小值为 40。超宽时尝试按逻辑分支断行。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
```

在同一层先按 `||` 划分分支。分支内的 `&&` 条件一起保留，分支仍超宽时再断行。

**格式化前**

```go
func canPublish(account Account, review Review) bool {
	return account.IdentityVerificationComplete && account.HasAcceptedCurrentTermsOfService || review.ApprovedBySupervisor && review.HasValidAuditRecord
}
```

**格式化后**

```go
func canPublish(account Account, review Review) bool {
	return account.IdentityVerificationComplete && account.HasAcceptedCurrentTermsOfService ||
		review.ApprovedBySupervisor && review.HasValidAuditRecord
}
```
