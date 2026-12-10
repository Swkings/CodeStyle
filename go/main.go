// Command goformat is the source-level Go adapter for code-style.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/scanner"
	"go/token"
	"io"
	"os"
	"path/filepath"
	"unicode/utf8"
)

type request struct {
	Root         string            `json:"root"`
	Files        []string          `json:"files"`
	Sources      map[string]string `json:"sources"`
	Write        bool              `json:"write"`
	CommentsOnly bool              `json:"commentsOnly"`
	styleOptions
}

type styleOptions struct {
	MaxWidth int           `json:"maxWidth"`
	TabWidth int           `json:"tabWidth"`
	Layout   layoutOptions `json:"style"`
}

type layoutOptions struct {
	MinParameters        int  `json:"minParameters"`
	MinResults           int  `json:"minResults"`
	ExpandStructFields   bool `json:"expandStructFields"`
	ExpandStructLiterals bool `json:"expandStructLiterals"`
}

var defaultStyle = styleOptions{
	MaxWidth: 120,
	TabWidth: 4,
	Layout: layoutOptions{
		MinParameters:        3,
		MinResults:           2,
		ExpandStructFields:   true,
		ExpandStructLiterals: true,
	},
}

type diagnostic struct {
	Line    int    `json:"line"`
	Column  int    `json:"column"`
	Rule    string `json:"rule"`
	Message string `json:"message"`
}

type fileResult struct {
	Path         string       `json:"path"`
	Output       *string      `json:"output,omitempty"`
	Diagnostics  []diagnostic `json:"diagnostics"`
	CommentLines []int        `json:"commentLines,omitempty"`
	Units        []syntaxUnit `json:"units,omitempty"`
}

// Columns use zero-based UTF-8 offsets, as in Python's AST.
type syntaxUnit struct {
	First     int  `json:"first"`
	StartByte int  `json:"startByte"`
	Last      int  `json:"last"`
	EndByte   int  `json:"endByte"`
	Comma     bool `json:"comma,omitempty"`
}

type response struct {
	Files []fileResult `json:"files"`
}

type goSource struct {
	path      string
	fullPath  string
	text      []byte
	positions *token.File
	tree      *ast.File
}

func main() {
	if err := run(context.Background(), os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
}

func run(
	ctx context.Context,
	input io.Reader,
	output io.Writer,
) error {
	req := request{
		styleOptions: defaultStyle,
	}
	if err := json.NewDecoder(input).Decode(&req); err != nil {
		return fmt.Errorf("invalid Go formatter request: %w", err)
	}
	if !filepath.IsAbs(req.Root) {
		return fmt.Errorf("formatter root must be absolute")
	}
	if req.MaxWidth <= 0 || req.TabWidth <= 0 {
		return fmt.Errorf("formatter widths must be positive")
	}

	root := filepath.Clean(req.Root)
	if absoluteRoot, err := filepath.EvalSymlinks(root); err == nil {
		root = absoluteRoot
	}
	files := make([]*goSource, len(req.Files))
	results := make([]fileResult, len(req.Files))
	overlay := map[string][]byte{}
	for i, name := range req.Files {
		results[i] = fileResult{
			Path:        name,
			Diagnostics: []diagnostic{},
		}
		path := filepath.FromSlash(name)
		if !filepath.IsLocal(path) || filepath.Ext(path) != ".go" {
			return fmt.Errorf("invalid Go source path %q", name)
		}

		absolutePath := filepath.Join(root, path)
		var source []byte
		if prepared, ok := req.Sources[name]; ok {
			source = []byte(prepared)
			overlay[absolutePath] = source
		} else {
			var err error
			source, err = os.ReadFile(absolutePath)
			if err != nil {
				results[i].Diagnostics = append(results[i].Diagnostics, issue("read", err.Error()))
				continue
			}
		}

		if req.CommentsOnly {
			results[i].CommentLines = sourceCommentLines(name, source)
			if bytes.Contains(source, []byte("no-cs")) {
				results[i].Units = sourceUnits(name, source)
			}
			continue
		}
		file, err := parseSource(name, absolutePath, source)
		if err != nil {
			results[i].Diagnostics = parseIssues(err, name, source)
			continue
		}
		if !ast.IsGenerated(file.tree) {
			files[i] = file
		}
	}

	if !req.CommentsOnly {
		types := newSyntaxTypes(files)
		hints := moduleTypeHints(ctx, files, overlay)
		for i, file := range files {
			if file == nil {
				continue
			}
			output, issues := processFile(file, req.Write, req.styleOptions, types, hints[file.fullPath])
			results[i].Diagnostics = append(results[i].Diagnostics, issues...)
			if output != nil {
				formatted := string(output)
				results[i].Output = &formatted
			}
		}
	}

	encoder := json.NewEncoder(output)
	encoder.SetEscapeHTML(false)
	return encoder.Encode(response{
		Files: results,
	})
}

func sourceUnits(name string, source []byte) []syntaxUnit {
	file, err := parseSource(name, name, source)
	if err != nil {
		return nil
	}
	var units []syntaxUnit
	ast.Inspect(file.tree, func(node ast.Node) bool {
		switch node.(type) {
		case ast.Decl, ast.Stmt, ast.Spec, *ast.Field:
			if node.End() > node.Pos() {
				first := file.positions.PositionFor(node.Pos(), false)
				last := file.positions.PositionFor(node.End(), false)
				_, comma := node.(*ast.Field)
				units = append(units, syntaxUnit{
					First:     first.Line,
					StartByte: first.Column - 1,
					Last:      last.Line,
					EndByte:   last.Column - 1,
					Comma:     comma,
				})
			}
		}
		return true
	})
	return units
}

func sourceCommentLines(name string, source []byte) []int {
	set := token.NewFileSet()
	file := set.AddFile(name, -1, len(source))
	var scan scanner.Scanner
	scan.Init(file, source, nil, scanner.ScanComments)
	var lines []int
	for {
		pos, kind, _ := scan.Scan()
		switch kind {
		case token.COMMENT:
			lines = append(lines, file.PositionFor(pos, false).Line)
		case token.EOF:
			return lines
		}
	}
}

func parseSource(
	name,
	fullPath string,
	source []byte,
) (
	*goSource,
	error,
) {
	set := token.NewFileSet()
	tree, err := parser.ParseFile(set, name, source, parser.ParseComments|parser.AllErrors)
	if err != nil {
		return nil, err
	}
	return &goSource{
		path:      name,
		fullPath:  fullPath,
		text:      source,
		positions: set.File(tree.Pos()),
		tree:      tree,
	}, nil
}

func issue(rule, message string) diagnostic {
	return diagnostic{
		Line:    1,
		Column:  1,
		Rule:    rule,
		Message: message,
	}
}

func parseIssues(
	err error,
	name string,
	source []byte,
) []diagnostic {
	if list, ok := err.(scanner.ErrorList); ok {
		issues := make([]diagnostic, 0, len(list))
		for _, failure := range list {
			before := source[:min(len(source), failure.Pos.Offset)]
			line := bytes.Count(before, []byte{'\n'}) + 1
			column := utf8.RuneCount(before[bytes.LastIndexByte(before, '\n')+1:]) + 1
			issues = append(issues, diagnostic{
				Line:    line,
				Column:  column,
				Rule:    "parse",
				Message: failure.Msg,
			})
		}
		return issues
	}
	return []diagnostic{issue("parse", fmt.Sprintf("%s: %v", name, err))}
}
