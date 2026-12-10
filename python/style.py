"""通过 AST 和 token 保留 Python 签名的语义与原始注释。"""

import ast
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
import io
import json
from pathlib import Path
import re
import sys
import tokenize


FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
PUNCTUATION = {"/", "*"}
BRACKETS = {"(": ")", "[": "]", "{": "}"}
LAYOUT = {tokenize.COMMENT, tokenize.NL, tokenize.NEWLINE, tokenize.INDENT, tokenize.DEDENT}


@dataclass(frozen=True)
class Style:
    max_width: int = 120
    tab_width: int = 4
    min_parameters: int = 3


class Source:
    def __init__(self, path, text):
        self.text = text
        self.tree = ast.parse(text, filename=path)
        self.nodes = list(ast.walk(self.tree))
        self.lines = list(io.StringIO(text))
        self.offsets = [0]
        for line in self.lines:
            self.offsets.append(self.offsets[-1] + len(line))
        self.tokens = list(tokenize.generate_tokens(io.StringIO(text).readline))
        self.starts = {token.start: i for i, token in enumerate(self.tokens) if token.type not in LAYOUT}
        self.ends = {token.end: i for i, token in enumerate(self.tokens) if token.type == tokenize.OP}
        self.brackets = {}
        stack = []
        for i, token in enumerate(self.tokens):
            if token.type != tokenize.OP:
                continue
            if token.string in BRACKETS:
                stack.append(i)
            elif token.string in BRACKETS.values():
                self.brackets[stack.pop()] = i
        self.openings = {close: opening for opening, close in self.brackets.items()}
        self.newline = "\r\n" if "\r\n" in text else "\n"
        self.unit = next((token.string for token in self.tokens if token.type == tokenize.INDENT), "    ")

    def position(self, line, byte_column):
        # AST 的列位置按 UTF-8 字节计算，tokenize 按 Unicode 字符计算。
        prefix = self.lines[line - 1].encode("utf-8")[:byte_column]
        return line, len(prefix.decode("utf-8"))

    def offset(self, position):
        line, column = position
        return self.offsets[line - 1] + column

    def indentation(self, line):
        return re.match(r"[ \t]*", self.lines[line - 1]).group()

    def span(self, node):
        return (
            self.position(node.lineno, node.col_offset),
            self.position(node.end_lineno, node.end_col_offset),
        )

    def formatted_strings(self):
        return [self.span(node) for node in self.nodes if isinstance(node, ast.JoinedStr)]

    def signatures(self, min_parameters):
        if not min_parameters:
            return
        methods = {
            member
            for node in self.nodes
            if isinstance(node, ast.ClassDef)
            for member in node.body
            if isinstance(member, FUNCTIONS)
        }
        for node in self.nodes:
            if not isinstance(node, FUNCTIONS):
                continue
            args = node.args
            positional = [*args.posonlyargs, *args.args]
            params = [*positional, *args.kwonlyargs]
            count = len(params) + int(args.vararg is not None) + int(args.kwarg is not None)
            has_receiver = node in methods and positional and positional[0].arg in {"self", "cls"}
            if count - int(bool(has_receiver)) < min_parameters:
                continue

            index = self.starts[self.position(node.lineno, node.col_offset)]
            opening = index + (3 if isinstance(node, ast.AsyncFunctionDef) else 2)
            # PEP 695 将泛型参数放在函数名和签名之间，先跳过整对方括号。
            if self.tokens[opening].string == "[":
                opening = self.brackets[opening] + 1
            # lambda 形参里的逗号没有括号包裹，利用默认值范围将其与签名分隔符区分。
            defaults = [default for default in (*args.defaults, *args.kw_defaults) if default is not None]
            yield opening, self.brackets[opening], defaults, node.lineno

    def field_tokens(
        self,
        opening,
        closing,
        protected,
    ):
        ranges = [
            (self.position(node.lineno, node.col_offset), self.position(node.end_lineno, node.end_col_offset))
            for node in protected
        ]
        start = last = None
        preceding = self.tokens[opening]
        fields = []
        i = opening + 1
        while i < closing:
            token = self.tokens[i]
            if token.type in LAYOUT:
                i += 1
                continue
            if token.type == tokenize.OP and token.string == "," and not any(
                left <= token.start < right for left, right in ranges
            ):
                if start is not None:
                    fields.append((preceding, start, last))
                preceding = token
                start = last = None
                i += 1
                continue
            if start is None:
                start = token
            i = self.brackets.get(i, i)
            last = self.tokens[i]
            i += 1
        if start is not None:
            fields.append((preceding, start, last))
        return fields, last or preceding

    def linebreak(
        self,
        left,
        right,
        indentation,
    ):
        return self.offset(left.end), self.offset(right.start), self.newline + indentation

    def apply(self, edits):
        text = self.text
        for start, end, replacement in sorted(set(edits), reverse=True):
            text = text[:start] + replacement + text[end:]
        return text


def diagnostic(token, message):
    line, column = token.start
    return {"line": line, "column": column + 1, "rule": "python-parameters", "message": message}


def signature_changes(source, min_parameters):
    diagnostics = []
    edits = []
    for opening, closing, defaults, line in source.signatures(min_parameters):
        previous = source.tokens[opening]
        indent = source.indentation(line)
        fields, tail = source.field_tokens(opening, closing, defaults)
        for separator, start, end in fields:
            # 斜杠和独立星号规定调用方式，不占用形参名额。
            if start is end and start.type == tokenize.OP and start.string in PUNCTUATION:
                continue
            if previous.end[0] == start.start[0]:
                diagnostics.append(diagnostic(start, "参数应逐项换行"))
                edits.append(source.linebreak(separator, start, indent + source.unit))
            previous = end
        close = source.tokens[closing]
        if tail.end[0] == close.start[0]:
            diagnostics.append(diagnostic(close, "参数结束括号应另起一行"))
            edits.append(source.linebreak(tail, close, indent))
    return diagnostics, edits


def width(text, tab_width):
    return len(text.rstrip("\r\n")) + (tab_width - 1) * text.count("\t")


def collection_candidates(source):
    formatted_strings = source.formatted_strings()
    for node in source.nodes:
        if isinstance(node, ast.Call):
            protected = [*node.args, *node.keywords]
        elif isinstance(node, ast.Dict):
            protected = [key for key in node.keys if key is not None] + node.values
        elif isinstance(node, (ast.List, ast.Set, ast.Tuple)):
            protected = node.elts
        else:
            continue
        if len(protected) < 2:
            continue
        close = source.ends.get(source.position(node.end_lineno, node.end_col_offset))
        if close is None or close not in source.openings:
            continue
        opening = source.openings[close]
        start = source.tokens[opening].start
        # 调试用的 f 字符串会把表达式的原文拼入结果。
        if any(left <= start < right for left, right in formatted_strings):
            continue
        # 赋值和返回中的元组可能省略括号。只有显式括号内才能安全续行。
        if not isinstance(node, ast.Call) and start != source.position(
            node.lineno, node.col_offset,
        ):
            continue
        yield opening, close, protected


def wrap_collections(source, style):
    if not any(width(line, style.tab_width) > style.max_width for line in source.lines):
        return source.text
    edits = []
    used_lines = set()
    for opening, closing, protected in collection_candidates(source):
        opener = source.tokens[opening]
        close = source.tokens[closing]
        line = opener.start[0]
        # 只拆分密集的单行容器。已跨行的单个表达式若超宽，交给调用方报告位置。
        if line != close.start[0] or line in used_lines:
            continue
        if width(source.lines[line - 1], style.tab_width) <= style.max_width:
            continue
        indent = source.indentation(line)
        fields, tail = source.field_tokens(opening, closing, protected)
        if len(fields) < 2 or any(start.start[0] != end.end[0] for _, start, end in fields):
            continue
        breaks = [source.linebreak(before, start, indent + source.unit) for before, start, _ in fields]
        breaks.append(source.linebreak(tail, close, indent))
        edits.extend(breaks)
        used_lines.add(line)
    return source.apply(edits)


def wrap_logical(source, style):
    wide = {
        number for number, line in enumerate(source.lines, start=1)
        if width(line, style.tab_width) > style.max_width
    }
    if not wide:
        return source.text
    formatted_strings = source.formatted_strings()
    for node in source.nodes:
        if not isinstance(node, ast.BoolOp):
            continue
        start, end = source.span(node)
        if any(left <= start < right for left, right in formatted_strings):
            continue
        operator = "or" if isinstance(node.op, ast.Or) else "and"
        breaks = []
        for left, right in zip(node.values, node.values[1:]):
            _, after_left = source.span(left)
            before_right, _ = source.span(right)
            first = bisect_left(source.tokens, after_left, key=lambda token: token.start)
            last = bisect_left(source.tokens, before_right, lo=first, key=lambda token: token.start)
            for token in source.tokens[first:last]:
                line, column = token.start
                if token.type == tokenize.NAME and token.string == operator and line in wide:
                    prefix = source.lines[line - 1][:column]
                    if prefix.strip():
                        breaks.append((source.offset((line, len(prefix.rstrip(" \t")))), source.offset(token.start)))
        if not breaks:
            continue

        indent = source.indentation(start[0])
        enclosing = [
            source.tokens[opening] for opening, closing in source.brackets.items()
            if source.tokens[opening].end <= start and end <= source.tokens[closing].start
        ]
        deeper = indent
        edits = []
        if not enclosing:
            deeper += source.unit
            first, last = source.offset(start), source.offset(end)
            edits.extend([
                (first, first, "(" + source.newline + deeper),
                (last, last, source.newline + indent + ")"),
            ])
        elif max(token.start for token in enclosing)[0] == start[0]:
            deeper += source.unit
        edits.extend((first, last, source.newline + deeper) for first, last in breaks)
        return source.apply(edits)
    return source.text


def inspect_file(
    root,
    name,
    write,
    style,
    text=None,
    verify_original=False,
):
    result = {"path": name, "diagnostics": []}
    try:
        if text is None:
            text = (root / name).read_bytes().decode("utf-8")
        bom = "\ufeff" if text.startswith("\ufeff") else ""
        source = Source(name, text[len(bom):])
        if verify_original:
            original = (root / name).read_bytes().decode("utf-8-sig")
            if ast.dump(ast.parse(original, filename=name)) != ast.dump(source.tree):
                result["diagnostics"].append({
                    "line": 1, "column": 1, "rule": "format-restore", "message": "恢复片段后语法结构发生变化。",
                })
                return result
        result["diagnostics"], edits = signature_changes(source, style.min_parameters)
        if not write:
            return result
        output = Source(name, source.apply(edits)) if edits else source
        while True:
            wrapped = wrap_logical(output, style)
            if wrapped == output.text:
                wrapped = wrap_collections(output, style)
            if wrapped == output.text:
                break
            output = Source(name, wrapped)
        if ast.dump(source.tree) != ast.dump(output.tree):
            result["diagnostics"].append({
                "line": 1, "column": 1, "rule": "python-format", "message": "格式化可能改变 Python 语义",
            })
            return result
        result["diagnostics"], _ = signature_changes(output, style.min_parameters)
        if bom + output.text != text:
            result["output"] = bom + output.text
    except (SyntaxError, tokenize.TokenError) as error:
        line, column = error.args[1] if isinstance(error, tokenize.TokenError) else (error.lineno, error.offset)
        result["diagnostics"] = [{
            "line": line or 1, "column": max(1, column or 1), "rule": "parse", "message": str(error.args[0]),
        }]
    except (OSError, UnicodeError) as error:
        result["diagnostics"] = [{"line": 1, "column": 1, "rule": "read", "message": str(error)}]
    return result


def syntax_units(name, text, decorators):
    tree = ast.parse(text, filename=name)
    units = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.stmt):
            continue
        first = node.lineno
        annotations = getattr(node, "decorator_list", [])
        if annotations:
            lines = decorators.get(node.col_offset, [])
            index = bisect_right(lines, annotations[0].lineno)
            if index:
                first = lines[index - 1]
        units.append({
            "first": first, "startByte": node.col_offset,
            "last": node.end_lineno, "endByte": node.end_col_offset,
        })
    return units


def directive_syntax(root, name, text):
    result = {"path": name, "commentLines": []}
    if text is None:
        try:
            text = (root / name).read_bytes().decode("utf-8")
        except (OSError, UnicodeError):
            return result
    text = text.removeprefix("\ufeff")
    try:
        decorators = {}
        for token in tokenize.generate_tokens(io.StringIO(text).readline):
            if token.type == tokenize.COMMENT:
                result["commentLines"].append(token.start[0])
            elif token.type == tokenize.OP and token.string == "@" and not token.line[:token.start[1]].strip():
                decorators.setdefault(token.start[1], []).append(token.start[0])
        if "no-cs" in text:
            result["units"] = syntax_units(name, text, decorators)
    except (SyntaxError, tokenize.TokenError):
        # 普通检查会报告文件的语法问题。
        pass
    return result


def main():
    request = json.load(sys.stdin.buffer)
    root = Path(request["root"])
    style = Style(
        max_width=request.get("maxWidth", 120),
        tab_width=request.get("tabWidth", 4),
        min_parameters=request.get("style", {}).get("minParameters", 3),
    )
    sources = request.get("sources", {})
    if request.get("commentsOnly"):
        files = [directive_syntax(root, name, sources.get(name)) for name in request["files"]]
    else:
        files = [
            inspect_file(root, name, request["write"], style, sources.get(name), request.get("verifyOriginal"))
            for name in request["files"]
        ]
    json.dump({"files": files}, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
