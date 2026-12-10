package main

import (
	"bytes"
	"fmt"
	"go/ast"
	"go/format"
	"go/scanner"
	"go/token"
	"sort"
	"unicode/utf8"
)

type span struct {
	start token.Pos
	end   token.Pos
}

type editor struct {
	file     *goSource
	edits    map[int]*insertion
	issues   []diagnostic
	tokens   []scannedToken
	useEdits bool
}

type insertion struct {
	prefix      string
	breakLine   bool
	replacement string
	replaceSize int
}

type scannedToken struct {
	position token.Pos
	kind     token.Token
}

func processFile(
	file *goSource,
	write bool,
	options styleOptions,
	types *syntaxTypes,
	hints map[int]bool,
) (
	[]byte,
	[]diagnostic,
) {
	classes := types.classes(file, hints)
	original := file.text
	if write {
		baseline, err := format.Source(original)
		if err != nil {
			return nil, []diagnostic{issue("go-format", err.Error())}
		}
		if !bytes.Equal(baseline, original) {
			file, err = parseSource(file.path, file.fullPath, baseline)
			if err != nil {
				return nil, parseIssues(err, file.path, baseline)
			}
		}
	}
	e := &editor{
		file:     file,
		useEdits: write,
	}
	e.checkLayouts(classes, options.Layout)
	if !write {
		return nil, e.issues
	}

	output, problem := e.render()
	if problem != nil {
		return nil, append(e.issues, *problem)
	}
	for range 24 {
		current, err := parseSource(file.path, file.fullPath, output)
		if err != nil {
			return nil, parseIssues(err, file.path, output)
		}
		pass := &editor{
			file:     current,
			useEdits: true,
		}
		pass.wrapLongLines(options.MaxWidth, options.TabWidth)
		next, problem := pass.render()
		if problem != nil || bytes.Equal(next, output) {
			break
		}
		output = next
	}

	final, err := parseSource(file.path, file.fullPath, output)
	if err != nil {
		return nil, parseIssues(err, file.path, output)
	}
	verified := &editor{
		file: final,
	}
	verified.checkLayouts(classes, options.Layout)
	if bytes.Equal(original, output) {
		return nil, verified.issues
	}
	return output, verified.issues
}

func (e *editor) checkLayouts(classes []bool, options layoutOptions) {
	compositeIndex := 0
	ast.Inspect(e.file.tree, func(node ast.Node) bool {
		switch n := node.(type) {
		case *ast.FuncType:
			e.fieldList(n.Params, options.MinParameters, true, "go-parameters", "Go 形参")
			e.fieldList(n.Results, options.MinResults, true, "go-results", "Go 返回值")
		case *ast.StructType:
			if options.ExpandStructFields {
				e.fieldList(n.Fields, 1, false, "go-struct-fields", "Go 结构体字段")
			}
		case *ast.CompositeLit:
			index := compositeIndex
			compositeIndex++
			if options.ExpandStructLiterals && index < len(classes) && classes[index] {
				e.checkList(n.Lbrace, n.Rbrace, nodeSpans(n.Elts), true, "go-struct-literal", "Go 结构体字段值")
			}
		}
		return true
	})
}

func (e *editor) fieldList(
	list *ast.FieldList,
	minimum int,
	comma bool,
	rule,
	label string,
) {
	if minimum == 0 || list == nil || !list.Opening.IsValid() || list.NumFields() < minimum {
		return
	}
	e.checkList(list.Opening, list.Closing, fieldSpans(list), comma, rule, label)
}

func fieldSpans(list *ast.FieldList) []span {
	spans := make([]span, 0, list.NumFields())
	for _, field := range list.List {
		for i, name := range field.Names {
			end := name.End()
			if i == len(field.Names)-1 {
				end = field.End()
			}
			spans = append(spans, span{
				start: name.Pos(),
				end:   end,
			})
		}
		if len(field.Names) == 0 {
			spans = append(spans, span{
				start: field.Pos(),
				end:   field.End(),
			})
		}
	}
	return spans
}

func nodeSpans[T ast.Node](nodes []T) []span {
	spans := make([]span, len(nodes))
	for i, node := range nodes {
		spans[i] = span{
			start: node.Pos(),
			end:   node.End(),
		}
	}
	return spans
}

func (e *editor) checkList(
	open token.Pos,
	close token.Pos,
	items []span,
	comma bool,
	rule string,
	label string,
) {
	if e.useEdits {
		e.expandList(open, close, items, comma)
		return
	}
	previous := open
	for _, item := range items {
		if e.sameLine(previous, item.start) {
			e.report(item.start, rule, label+"应逐项换行")
			return
		}
		previous = item.end
	}
	if len(items) != 0 && e.sameLine(previous, close) {
		e.report(close, rule, label+"的结束括号应另起一行")
	}
}

func (e *editor) expandList(
	open,
	close token.Pos,
	items []span,
	comma bool,
) {
	if len(items) == 0 {
		return
	}
	previous := open
	for _, item := range items {
		if e.sameLine(previous, item.start) {
			e.editAt(item.start).breakLine = true
		}
		previous = item.end
	}
	if e.sameLine(previous, close) {
		if comma && !e.hasComma(previous, close) {
			e.editAt(previous).prefix = ","
		}
		e.editAt(close).breakLine = true
	}
}

func (e *editor) sameLine(a, b token.Pos) bool {
	return e.line(a) == e.line(b)
}

func (e *editor) line(pos token.Pos) int {
	return e.file.positions.PositionFor(pos, false).Line
}

func (e *editor) report(
	pos token.Pos,
	rule,
	message string,
) {
	physical := e.file.positions.PositionFor(pos, false)
	line := e.file.positions.Offset(e.file.positions.LineStart(physical.Line))
	col := utf8.RuneCount(e.file.text[line:physical.Offset]) + 1
	e.issues = append(e.issues, diagnostic{
		Line:    physical.Line,
		Column:  col,
		Rule:    rule,
		Message: message,
	})
}

func (e *editor) editAt(pos token.Pos) *insertion {
	offset := e.file.positions.Offset(pos)
	if e.edits == nil {
		e.edits = map[int]*insertion{}
	}
	edit := e.edits[offset]
	if edit == nil {
		edit = &insertion{}
		e.edits[offset] = edit
	}
	return edit
}

func (e *editor) hasComma(start, end token.Pos) bool {
	tokens := e.scanTokens()
	first := sort.Search(len(tokens), func(i int) bool {
		return tokens[i].position >= start
	})
	for _, tok := range tokens[first:] {
		if tok.position >= end {
			return false
		}
		if tok.kind == token.COMMA {
			return true
		}
	}
	return false
}

func (e *editor) scanTokens() []scannedToken {
	if e.tokens != nil {
		return e.tokens
	}
	set := token.NewFileSet()
	file := set.AddFile(e.file.path, -1, len(e.file.text))
	var s scanner.Scanner
	s.Init(file, e.file.text, nil, 0)
	for {
		pos, kind, _ := s.Scan()
		if kind == token.EOF {
			return e.tokens
		}
		e.tokens = append(e.tokens, scannedToken{
			position: e.file.positions.Pos(file.Offset(pos)),
			kind:     kind,
		})
	}
}

func (e *editor) render() (
	[]byte,
	*diagnostic,
) {
	if len(e.edits) == 0 {
		return e.file.text, nil
	}
	var pasted bytes.Buffer
	offsets := make([]int, 0, len(e.edits))
	for offset := range e.edits {
		offsets = append(offsets, offset)
	}
	sort.Ints(offsets)
	previous := 0
	for _, offset := range offsets {
		edit := e.edits[offset]
		pasted.Write(e.file.text[previous:offset])
		pasted.WriteString(edit.prefix)
		if edit.breakLine {
			pasted.WriteByte('\n')
		}
		pasted.WriteString(edit.replacement)
		previous = offset + edit.replaceSize
	}
	pasted.Write(e.file.text[previous:])

	output, err := format.Source(pasted.Bytes())
	if err != nil {
		problem := issue("go-format", fmt.Sprintf("无法安全调整 Go 排版: %v", err))
		return e.file.text, &problem
	}
	return output, nil
}
