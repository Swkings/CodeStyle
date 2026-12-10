# Java 代码风格

[代码风格总览](../../STYLE.md)

## 格式化、检查与生成文件

```yaml
lint:
  java:
    # 默认 []，跳过原生预格式化。填写命令和参数数组可启用该步骤。
    # 命令从标准输入读取源码并将格式化结果写到标准输出。
    format: []
    # 默认 []，跳过原生只读检查。填写命令和参数数组可启用该步骤。
    # {file} 和 {dir} 分别传入目标文件和目录。
    check: []
# 默认 []，沿用默认扫描排除项。添加相对项目根目录的 glob 可排除生成路径。
ignore: []
```

使用 `codestyle fmt --changed --with-lint` 格式化有变更的 Java 源码和测试。项目已有的格式化器、Checkstyle 等工具可通过上述命令接入。生成的 Java 文件沿用项目原有的生成方式，带生成标记的文件会跳过格式化。

## 用注释跳过格式化

```yaml
# 源码注释 // codestyle:ignore-file 跳过整个文件的 CodeStyle 格式化和检查。
# 源码注释 // no-cs 保留下一条完整语句或声明的原排版。
```

```java
// no-cs
Response response = send(
        stand,   flight,
        scheduled
);
```

## 导入分组

```yaml
java:
  # true 为默认值，按项目和第三方、java/javax、静态导入的顺序分组。
  # 每组按名称排序，组间留空行。false 关闭导入排版。
  sortImports: true
```

导入间的注释作为排序边界。

**格式化前**

```java
import static java.util.Collections.emptyList;
import java.util.List;
import org.slf4j.Logger;
import javax.sql.DataSource;
import org.slf4j.LoggerFactory;
```

**格式化后**

```java
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import javax.sql.DataSource;

import static java.util.Collections.emptyList;
```

## 类型正文、缩进与声明注解

```yaml
java:
  # 默认 4 个空格。正整数指定代码块每层缩进。
  indentWidth: 4
  # true 为默认值，非空顶层类型的开花括号后留一个空行。
  # false 取消这项空行规则。
  blankLineAfterTypeOpening: true
  # true 为默认值，类型、字段、方法和构造器的前置注解分别独占一行。
  # false 取消前置注解单独成行的规则。
  annotationsOnOwnLine: true
```

形参和 record 组件上的注解跟随各自声明。Java 文本块保留原内容。

**格式化前**

```java
@Deprecated class Example {
  @Deprecated Object legacy;
}
```

**格式化后**

```java
@Deprecated
class Example {

    @Deprecated
    Object legacy;
}
```

## 方法和构造器的形参

```yaml
java:
  # 默认 3。正整数指定触发逐项换行的形参或 record 组件数量。
  # false 关闭按数量触发的形参换行。
  minParameters: 3
  # 默认 8 个空格。正整数指定相对于开括号所在行的续行缩进。
  continuationIndent: 8
```

形参或 record 组件分别独占一行，结束括号与开括号所在行的行首缩进对齐。

**格式化前**

```java
record Flight(String stand, String flight, String scheduled) {}
```

**格式化后**

```java
record Flight(
        String stand,
        String flight,
        String scheduled
) {}
```

## 方法和构造器的实参

```yaml
java:
  # 默认 3。正整数指定触发逐项换行的实参数量。
  # false 关闭按数量触发的实参换行。
  minArguments: 3
  # 默认 8 个空格。嵌套调用按各自开括号所在行计算续行缩进。
  continuationIndent: 8
```

适用于普通调用、`new`、`this(...)` 和 `super(...)`。三个及以上实参逐项换行，结束括号另起一行。

**格式化前**

```java
return save(new Flight(stand, flight, scheduled), source, clock);
```

**格式化后**

```java
return save(
        new Flight(
                stand,
                flight,
                scheduled
        ),
        source,
        clock
);
```

## 超宽的逻辑表达式

```yaml
# 默认 120 列，最小值为 40。超宽时尝试按逻辑分支断行。
maxWidth: 120
# 默认每个制表符按 4 列计算，取大于等于 1 的整数。
tabWidth: 4
java:
  # 默认 8 个空格。正整数指定条件续行缩进。
  continuationIndent: 8
```

优先在同一层的 `||` 处拆分分支，分支仍超宽时再拆 `&&`。括号和短路顺序沿用原表达式。格式化后仍超宽的行会产生行宽诊断。

**格式化前**

```java
return account.hasVerifiedIdentity() && account.hasAcceptedCurrentTerms() || approval.isFromAuthorizedReviewer() && approval.hasAuditRecord();
```

**格式化后**

```java
return account.hasVerifiedIdentity() && account.hasAcceptedCurrentTerms() ||
        approval.isFromAuthorizedReviewer() && approval.hasAuditRecord();
```
