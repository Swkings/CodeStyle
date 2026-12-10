package main

import (
	"bytes"
	"encoding/json"
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRunFormatsDeclarationsAndLiterals(t *testing.T) {
	root := t.TempDir()
	sources := map[string]string{
		"go.mod": "module example.test/project\n\ngo 1.27.3\n",
		"row.go": `package example
import "net/url"
type Record struct { A, B int; Note string }
type Alias = Record
type Reader interface { Open(a, b, c int) (Record, error) }
type Callback func(a, b, c int) (value int, err error)
func (r Record) Two(a, b int) int { return r.A + a + b }
func (r Record) Three(a, b, c int) (left, right int) { return r.A + a, r.B + b + c }
var _ = []Alias{{A: 1, B: 2, Note: "record"}}
var _ = []url.URL{{Host: "fixture"}}
var _ = map[Record]*Alias{{A: 1}: {B: 2}}
var _ = struct { A Record }{A: Alias{A: 1}}
var _ = func(a, b, c int) (int, error) { return a + b + c, nil }
var _ = Record{}
var _ = []int{1, 2, 3}
`,
		"inactive.go": `//go:build customfuture

package example

import row "example.test/project/model"

type FutureAlias = row.Record
type FutureRows []FutureAlias
var _ = FutureRows{{Value: 2}}
`,
		"model/record.go": "package model\n\ntype Record struct { Value int }\n",
		"generated.go": `// Code generated from fixture. DO NOT EDIT.

package example

func Generated(a, b, c int) {}
`,
	}
	for name, contents := range sources {
		writeFixture(t, root, name, contents)
	}

	files := []string{"row.go", "inactive.go", "model/record.go", "generated.go"}
	initial := runFixture(t, root, files, false)
	rules := map[string]int{}
	for _, result := range initial.Files {
		if result.Output != nil {
			t.Fatal("check produced a write result")
		}
		for _, issue := range result.Diagnostics {
			rules[issue.Rule]++
		}
	}
	for rule, minimum := range map[string]int{
		"go-parameters": 4, "go-results": 4, "go-struct-fields": 3, "go-struct-literal": 7,
	} {
		if rules[rule] < minimum {
			t.Errorf("got %d %s issues, expected at least %d; all rules: %v", rules[rule], rule, minimum, rules)
		}
	}

	formatted := runFixture(t, root, files, true)
	for _, result := range formatted.Files {
		if len(result.Diagnostics) != 0 {
			t.Fatalf("%s: %+v", result.Path, result.Diagnostics)
		}
		current, err := os.ReadFile(filepath.Join(root, result.Path))
		if err != nil || string(current) != sources[result.Path] {
			t.Fatalf("adapter mutated %q directly: %v", result.Path, err)
		}
		if result.Path == "generated.go" {
			if result.Output != nil {
				t.Fatal("generated source was formatted")
			}
			continue
		}
		if result.Output == nil {
			t.Fatalf("%s was not formatted", result.Path)
		}
		if result.Path == "row.go" && !strings.Contains(*result.Output, "[]url.URL{{\n") {
			t.Fatal("an imported slice element with omitted type was not expanded")
		}
		writeFixture(t, root, result.Path, *result.Output)
	}

	for _, result := range runFixture(t, root, files, true).Files {
		if result.Output != nil || len(result.Diagnostics) != 0 {
			t.Fatalf("second pass changed %s: %+v", result.Path, result.Diagnostics)
		}
	}
}

func TestPreservesStringValuesOperandPrecedenceAndLayout(t *testing.T) {
	escaped :=
		`"This string includes an escaped quote \" and nul \x00, invalid UTF-8 \xff, a tab \t and a line break\n"`
	raw := "`" + strings.Repeat("测试输入, preserveme; ", 7) + "`"
	source := "package example\n" +
		"type text string\n" +
		"const Escaped text = " + escaped + "\n" +
		"const Raw = " + raw + "\n" +
		"var First = " + raw + "[0]\n" +
		"func Sink(...string) {}\n" +
		"func Usage() { Sink(" + escaped + ", " + raw + ") }\n"
	file := parseFixture(t, source)
	plainText := []byte(source)
	ts := newSyntaxTypes([]*goSource{file})
	options := defaultStyle
	options.MaxWidth = 72
	output, issues := processFile(file, true, options, ts, nil)
	if bytes.Equal(output, plainText) || output == nil || len(issues) != 0 {
		t.Fatalf("expected valid and changed source, got %q, %+v", output, issues)
	}

	for _, line := range bytes.Split(output, []byte{'\n'}) {
		if columns(line, options.TabWidth) > options.MaxWidth {
			t.Errorf("line remains over width: %s", line)
		}
	}
	after := parseFixture(t, string(output))
	beforeTypes := checkFixture(t, source)
	afterTypes := checkFixture(t, string(output))
	for _, name := range []string{"Escaped", "Raw"} {
		original := beforeTypes.Scope().Lookup(name).(*types.Const)
		formatted := afterTypes.Scope().Lookup(name).(*types.Const)
		if constant.StringVal(original.Val()) != constant.StringVal(formatted.Val()) ||
			original.Type().String() != formatted.Type().String() {
			t.Errorf("%s: constant type or bytes changed", name)
		}
	}
	var index ast.Expr
	ast.Inspect(after.tree, func(node ast.Node) bool {
		if expr, ok := node.(*ast.IndexExpr); ok {
			index = expr.X
		}
		return true
	})
	if _, ok := index.(*ast.ParenExpr); !ok {
		t.Fatalf("index target changed precedence: %T", index)
	}
	if output, issues := processFile(after, true, options, ts, nil); output != nil || len(issues) != 0 {
		t.Fatalf("second pass changed source: %q, %+v", output, issues)
	}
}

func TestIneligibleStringSyntaxStaysInSingleLiteral(t *testing.T) {
	longName := strings.Repeat("workspace", 12)
	source := "package example\n\n" +
		"import _ \"example.test/" + longName + "\"\n\n" +
		"type Tagged struct {\n\tName string `json:\"" + longName + "\"`\n}\n\n" +
		"const Multiline = `\n" + longName + "\n`\n\n" +
		"//line another.go:5\n" +
		"const LineMapped = \"" + longName + "\"\n"
	file := parseFixture(t, source)
	options := defaultStyle
	options.MaxWidth = 60
	output, issues := processFile(file, true, options, newSyntaxTypes([]*goSource{file}), nil)
	if output != nil || len(issues) != 0 {
		t.Fatalf("ineligible syntax was changed: %q, %+v", output, issues)
	}
}

func runFixture(
	t *testing.T,
	root string,
	files []string,
	write bool,
) response {
	t.Helper()
	data, err := json.Marshal(request{
		Root:         root,
		Files:        files,
		Write:        write,
		styleOptions: defaultStyle,
	})
	if err != nil {
		t.Fatal(err)
	}
	var encoded bytes.Buffer
	if err := run(t.Context(), bytes.NewReader(data), &encoded); err != nil {
		t.Fatal(err)
	}
	var result response
	if err := json.Unmarshal(encoded.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func writeFixture(
	t *testing.T,
	root,
	name,
	text string,
) {
	t.Helper()
	path := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0644); err != nil {
		t.Fatal(err)
	}
}

func parseFixture(t *testing.T, source string) *goSource {
	t.Helper()
	name := filepath.Join(t.TempDir(), "fixture.go")
	file, err := parseSource(name, name, []byte(source))
	if err != nil {
		t.Fatal(err)
	}
	return file
}

func checkFixture(t *testing.T, source string) *types.Package {
	t.Helper()
	file := parseFixture(t, source)
	fset := token.NewFileSet()
	// parseSource 使用的是第一个 token.File，重建同样的 FileSet 后位置仍然匹配。
	mapping := fset.AddFile(file.path, -1, len(source))
	mapping.SetLinesForContent([]byte(source))
	config := &types.Config{}
	checked, err := config.Check("example.test/constant", fset, []*ast.File{file.tree}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return checked
}
