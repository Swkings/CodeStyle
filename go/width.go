package main

import (
	"bytes"
	"go/ast"
	"go/token"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type wrapCandidate struct {
	priority int
	apply    func()
}

// 优先在语法允许续行的位置断行。没有合适的语法边界时，再拆分单行字符串。
func (e *editor) wrapLongLines(maxWidth, tabWidth int) {
	lines := bytes.Split(e.file.text, []byte{'\n'})
	wide := make(map[int]bool)
	for i, line := range lines {
		content := bytes.TrimSuffix(line, []byte{'\r'})
		if columns(content, tabWidth) > maxWidth {
			wide[i+1] = true
		}
	}
	if len(wide) == 0 {
		return
	}

	selected := map[int]wrapCandidate{}
	offer := func(
		pos token.Pos,
		priority int,
		apply func(),
	) {
		line := e.line(pos)
		if wide[line] && priority > selected[line].priority {
			selected[line] = wrapCandidate{
				priority: priority,
				apply:    apply,
			}
		}
	}
	list := func(
		open,
		close token.Pos,
		items []span,
		comma bool,
		priority int,
	) {
		e.offerListBreaks(open, close, items, comma, priority, offer)
	}
	breakAfter := func(
		before,
		after token.Pos,
		priority int,
	) {
		if e.sameLine(before, after) {
			offer(after, priority, func() {
				e.editAt(after).breakLine = true
			})
		}
	}

	preserve := map[*ast.BasicLit]bool{}
	grouped := map[*ast.BinaryExpr]bool{}
	ast.Inspect(e.file.tree, func(node ast.Node) bool {
		switch n := node.(type) {
		case *ast.ImportSpec:
			preserve[n.Path] = true
		case *ast.Field:
			if n.Tag != nil {
				preserve[n.Tag] = true
			}
		case *ast.BasicLit:
			if n.Kind != token.STRING || preserve[n] || !wide[e.line(n.Pos())] {
				break
			}
			if cooked := e.splitLiteral(n, maxWidth, tabWidth); cooked != "" {
				offer(n.Pos(), 5, func() {
					change := e.editAt(n.Pos())
					change.replacement = cooked
					change.replaceSize = int(n.End() - n.Pos())
				})
			}
		case *ast.CallExpr:
			args := nodeSpans(n.Args)
			if n.Ellipsis.IsValid() && len(args) != 0 {
				args[len(args)-1].end = n.Ellipsis + 3
			}
			list(n.Lparen, n.Rparen, args, true, 60)
		case *ast.CompositeLit:
			list(n.Lbrace, n.Rbrace, nodeSpans(n.Elts), true, 65)
		case *ast.IndexListExpr:
			list(n.Lbrack, n.Rbrack, nodeSpans(n.Indices), true, 55)
		case *ast.FuncType:
			for _, fields := range []*ast.FieldList{n.Params, n.Results} {
				if fields != nil && fields.Opening.IsValid() {
					list(fields.Opening, fields.Closing, fieldSpans(fields), true, 70)
				}
			}
		case *ast.BinaryExpr:
			switch n.Op {
			case token.LOR:
				if !grouped[n] {
					var splits []token.Pos
					for branch := n; branch != nil && branch.Op == token.LOR; {
						grouped[branch] = true
						if e.sameLine(branch.OpPos, branch.Y.Pos()) && wide[e.line(branch.Y.Pos())] {
							splits = append(splits, branch.Y.Pos())
						}
						branch, _ = branch.X.(*ast.BinaryExpr)
					}
					for _, pos := range splits {
						offer(pos, 75, func() {
							for _, breakAt := range splits {
								e.editAt(breakAt).breakLine = true
							}
						})
					}
				}
			case token.LAND:
				breakAfter(n.OpPos, n.Y.Pos(), 75)
			default:
				breakAfter(n.OpPos, n.Y.Pos(), 31)
			}
		case *ast.BlockStmt:
			if len(n.List) > 0 && e.sameLine(n.Lbrace, n.Rbrace) {
				list(n.Lbrace, n.Rbrace, nodeSpans(n.List), false, 45)
			}
		case *ast.AssignStmt:
			if len(n.Rhs) > 0 {
				breakAfter(n.TokPos, n.Rhs[0].Pos(), 20)
			}
		case *ast.ValueSpec:
			if len(n.Values) > 1 {
				wrapExpressions(n.Values, breakAfter)
			}
		case *ast.ReturnStmt:
			wrapExpressions(n.Results, breakAfter)
		}
		return true
	})

	numbers := make([]int, 0, len(selected))
	for line := range selected {
		numbers = append(numbers, line)
	}
	sort.Ints(numbers)
	for _, line := range numbers {
		selected[line].apply()
	}
}

func (e *editor) offerListBreaks(
	open token.Pos,
	close token.Pos,
	items []span,
	comma bool,
	priority int,
	offer func(
		token.Pos,
		int,
		func(),
	),
) {
	// 同一布局中的边界一起处理，避免在已有的列表换行中产生不对称的结束括号。
	previous := open
	expand := func() { e.expandList(open, close, items, comma) }
	for _, item := range items {
		if e.sameLine(previous, item.start) {
			offer(item.start, priority, expand)
		}
		previous = item.end
	}
	if len(items) > 0 && e.sameLine(previous, close) {
		offer(close, priority, expand)
	}
}

func wrapExpressions(expressions []ast.Expr, breakAfter func(
	token.Pos,
	token.Pos,
	int,
)) {
	for i, expr := range expressions {
		if i > 0 {
			breakAfter(expressions[i-1].End(), expr.Pos(), 25)
		}
	}
}

func columns(text []byte, tabWidth int) int {
	return utf8.RuneCount(text) + (tabWidth-1)*bytes.Count(text, []byte{'\t'})
}

func (e *editor) splitLiteral(
	literal *ast.BasicLit,
	maxWidth,
	tabWidth int,
) string {
	if strings.ContainsAny(literal.Value, "\r\n") {
		return ""
	}
	physical := e.file.positions.PositionFor(literal.Pos(), false)
	adjusted := e.file.positions.PositionFor(literal.Pos(), true)
	end := e.file.positions.Offset(literal.End())
	if physical.Filename != adjusted.Filename ||
		physical.Line != adjusted.Line ||
		!bytes.Equal(e.file.text[physical.Offset:end], []byte(literal.Value)) {
		return ""
	}
	value, err := strconv.Unquote(literal.Value)
	if err != nil {
		return ""
	}
	quote := strconv.Quote
	if strings.HasPrefix(literal.Value, "`") {
		quote = func(value string) string { return "`" + value + "`" }
	}
	start := e.file.positions.Offset(e.file.positions.LineStart(physical.Line))
	prefix := e.file.text[start:physical.Offset]
	indent := columns(prefix[:len(prefix)-len(bytes.TrimLeft(prefix, " \t"))], tabWidth)
	firstWidth := maxWidth - columns(prefix, tabWidth) - len("( +")
	continuationWidth := maxWidth - indent - tabWidth - 4
	if firstWidth < 5 || continuationWidth < 5 {
		return ""
	}
	parts := splitStringValue(value, quote, firstWidth, continuationWidth, tabWidth)
	if len(parts) < 2 {
		return ""
	}
	// 括号保留原字面量的运算优先级，例如 "xxxx"[i] 和 key == "xxxx"。
	return "(" + strings.Join(parts, " +\n") + ")"
}

func splitStringValue(
	value string,
	quote func(string) string,
	firstWidth,
	continuationWidth int,
	tabWidth int,
) []string {
	var parts []string
	for width := firstWidth; len(value) > 0; width = continuationWidth {
		last, preferred := 0, 0
		for i := 0; i < len(value); {
			char, size := utf8.DecodeRuneInString(value[i:])
			i += size
			encodedWidth := columns([]byte(quote(value[:i])), tabWidth)
			if encodedWidth > width {
				break
			}
			last = i
			if encodedWidth*4 >= width*3 && (unicode.IsSpace(char) || strings.ContainsRune(",;}", char)) {
				preferred = i
			}
		}
		if last == 0 {
			return nil
		}
		if preferred != 0 && last < len(value) {
			last = preferred
		}
		parts = append(parts, quote(value[:last]))
		value = value[last:]
	}
	return parts
}
