# Go 代码风格

[代码风格总览](../../STYLE.md)

## 形参达到 3 项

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

**格式化前**

```go
type Point struct { X int; Y int }
```

**格式化后**

```go
type Point struct {
	X int
	Y int
}
```

## 非空结构体字面量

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

**格式化前**

```go
func canPublish(account Account) bool {
	return account.IdentityVerificationComplete && account.HasAcceptedCurrentTermsOfService && account.TwoFactorAuthenticationEnabled
}
```

**格式化后**

```go
func canPublish(account Account) bool {
	return account.IdentityVerificationComplete && account.HasAcceptedCurrentTermsOfService &&
		account.TwoFactorAuthenticationEnabled
}
```
