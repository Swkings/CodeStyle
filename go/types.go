package main

import (
	"context"
	"go/ast"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/mod/modfile"
	"golang.org/x/tools/go/packages"
)

type typeHints map[string]map[int]bool

type goModule struct {
	root string
	path string
}

// 加载器只处理本机可编译的文件；布局检查仍遍历每个传入文件，类型缺失时使用语法信息。
func moduleTypeHints(ctx context.Context, files []*goSource, overlay map[string][]byte) typeHints {
	hints := typeHints{}
	modules := map[string]map[string]bool{}
	known := map[string]bool{}
	finder := moduleFinder{}
	for _, file := range files {
		if file == nil {
			continue
		}
		known[file.fullPath] = true
		module := finder.forDir(filepath.Dir(file.fullPath))
		if module.root == "" {
			continue
		}
		directory, err := filepath.Rel(module.root, filepath.Dir(file.fullPath))
		if err != nil {
			continue
		}
		pattern := "./" + filepath.ToSlash(directory)
		if directory == "." {
			pattern = "."
		}
		if modules[module.root] == nil {
			modules[module.root] = map[string]bool{}
		}
		modules[module.root][pattern] = true
	}

	for directory, patterns := range modules {
		names := make([]string, 0, len(patterns))
		for pattern := range patterns {
			names = append(names, pattern)
		}
		sort.Strings(names)
		config := &packages.Config{
			Context:    ctx,
			Dir:        directory,
			Mode:       packages.LoadSyntax,
			Tests:      true,
			BuildFlags: []string{"-mod=readonly"},
			Overlay:    overlay,
		}
		loaded, _ := packages.Load(config, names...)
		for _, pkg := range loaded {
			for _, tree := range pkg.Syntax {
				positionFile := pkg.Fset.File(tree.Pos())
				path := filepath.Clean(positionFile.Name())
				if !known[path] || pkg.TypesInfo == nil {
					continue
				}
				if hints[path] == nil {
					hints[path] = map[int]bool{}
				}
				ast.Inspect(tree, func(node ast.Node) bool {
					literal, ok := node.(*ast.CompositeLit)
					if !ok {
						return true
					}
					if typ := pkg.TypesInfo.TypeOf(literal); typ != nil && typ != types.Typ[types.Invalid] {
						hints[path][positionFile.Offset(literal.Lbrace)] = isStruct(typ)
					}
					return true
				})
			}
		}
	}
	return hints
}

func isStruct(typ types.Type) bool {
	underlying := typ.Underlying()
	if pointer, ok := underlying.(*types.Pointer); ok {
		underlying = pointer.Elem().Underlying()
	}
	_, ok := underlying.(*types.Struct)
	return ok
}

type moduleFinder map[string]goModule

func (finder moduleFinder) forDir(dir string) goModule {
	if found, ok := finder[dir]; ok {
		return found
	}
	if data, err := os.ReadFile(filepath.Join(dir, "go.mod")); err == nil {
		found := goModule{
			root: dir,
			path: modfile.ModulePath(data),
		}
		finder[dir] = found
		return found
	}
	var found goModule
	if parent := filepath.Dir(dir); parent != dir {
		found = finder.forDir(parent)
	}
	finder[dir] = found
	return found
}

type declaredType struct {
	file *goSource
	expr ast.Expr
}

type syntaxTypes struct {
	modules  moduleFinder
	packages map[string]map[string][]declaredType
}

func newSyntaxTypes(files []*goSource) *syntaxTypes {
	types := &syntaxTypes{
		modules:  moduleFinder{},
		packages: map[string]map[string][]declaredType{},
	}
	indexed := map[string]bool{}
	for _, file := range files {
		if file == nil {
			continue
		}
		dir := filepath.Dir(file.fullPath)
		if indexed[dir] {
			continue
		}
		indexed[dir] = true
		types.readDirectory(dir)
	}
	return types
}

func (types *syntaxTypes) readDirectory(dir string) {
	if _, loaded := types.packages[dir]; loaded {
		return
	}
	index := map[string][]declaredType{}
	types.packages[dir] = index
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		path := filepath.Join(dir, entry.Name())
		if entry.IsDir() || entry.Type()&os.ModeSymlink != 0 || filepath.Ext(path) != ".go" {
			continue
		}
		source, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		file, err := parseSource(path, path, source)
		if err != nil {
			continue
		}
		for _, declaration := range file.tree.Decls {
			decl, ok := declaration.(*ast.GenDecl)
			if !ok || decl.Tok != token.TYPE {
				continue
			}
			for _, spec := range decl.Specs {
				typ := spec.(*ast.TypeSpec)
				index[typ.Name.Name] = append(index[typ.Name.Name], declaredType{
					file: file,
					expr: typ.Type,
				})
			}
		}
	}
}

func (types *syntaxTypes) simpleShape(value declaredType) declaredType {
	seen := map[ast.Expr]bool{}
	for value.expr != nil && !seen[value.expr] {
		seen[value.expr] = true
		switch expr := value.expr.(type) {
		case *ast.Ident:
			value = types.identifier(value.file, expr)
		case *ast.SelectorExpr:
			value = types.imported(value.file, expr)
		case *ast.ParenExpr:
			value.expr = expr.X
		case *ast.IndexExpr:
			value.expr = expr.X
		case *ast.IndexListExpr:
			value.expr = expr.X
		case *ast.StarExpr:
			value.expr = expr.X
		default:
			return value
		}
	}
	return declaredType{}
}

func (types *syntaxTypes) identifier(file *goSource, name *ast.Ident) declaredType {
	if name.Obj != nil {
		if decl, ok := name.Obj.Decl.(*ast.TypeSpec); ok {
			return declaredType{
				file: file,
				expr: decl.Type,
			}
		}
	}
	dir := filepath.Dir(file.fullPath)
	for _, typ := range types.packages[dir][name.Name] {
		if typ.file.tree.Name.Name == file.tree.Name.Name {
			return typ
		}
	}
	return declaredType{}
}

func (types *syntaxTypes) imported(file *goSource, name *ast.SelectorExpr) declaredType {
	pkg, ok := name.X.(*ast.Ident)
	if !ok {
		return declaredType{}
	}
	module := types.modules.forDir(filepath.Dir(file.fullPath))
	if module.path == "" {
		return declaredType{}
	}
	for _, spec := range file.tree.Imports {
		path, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			continue
		}
		part, found := strings.CutPrefix(path, module.path+"/")
		if !found {
			if path != module.path {
				continue
			}
			part = ""
		}
		subdir := filepath.FromSlash(part)
		if subdir != "" && !filepath.IsLocal(subdir) {
			continue
		}
		dir := filepath.Join(module.root, subdir)
		types.readDirectory(dir)
		for _, typ := range types.packages[dir][name.Sel.Name] {
			packageName := typ.file.tree.Name.Name
			if spec.Name != nil {
				packageName = spec.Name.Name
			}
			if packageName == pkg.Name {
				return typ
			}
		}
	}
	return declaredType{}
}

func (types *syntaxTypes) classes(file *goSource, hints map[int]bool) []bool {
	expected := map[*ast.CompositeLit]declaredType{}
	var classes []bool
	ast.Inspect(file.tree, func(node ast.Node) bool {
		literal, ok := node.(*ast.CompositeLit)
		if !ok {
			return true
		}
		hint := expected[literal]
		if literal.Type != nil {
			hint = declaredType{
				file: file,
				expr: literal.Type,
			}
		}
		shape := types.simpleShape(hint)
		_, structLiteral := shape.expr.(*ast.StructType)
		if typed, ok := hints[file.positions.Offset(literal.Lbrace)]; ok {
			structLiteral = typed
		}
		classes = append(classes, structLiteral)
		nestedShapes(literal, shape, expected)
		return true
	})
	return classes
}

func nestedShapes(
	literal *ast.CompositeLit,
	shape declaredType,
	expected map[*ast.CompositeLit]declaredType,
) {
	setChild := func(child, typ ast.Expr) {
		if child, ok := child.(*ast.CompositeLit); ok {
			expected[child] = declaredType{
				file: shape.file,
				expr: typ,
			}
		}
	}
	for i, item := range literal.Elts {
		kv, keyed := item.(*ast.KeyValueExpr)
		switch typ := shape.expr.(type) {
		case *ast.ArrayType:
			if keyed {
				item = kv.Value
			}
			setChild(item, typ.Elt)
		case *ast.MapType:
			if keyed {
				setChild(kv.Key, typ.Key)
				setChild(kv.Value, typ.Value)
			}
		case *ast.StructType:
			if keyed {
				if key, ok := kv.Key.(*ast.Ident); ok {
					setChild(kv.Value, namedFieldType(typ.Fields, key.Name))
				}
			} else {
				setChild(item, indexedFieldType(typ.Fields, i))
			}
		}
	}
}

func namedFieldType(fields *ast.FieldList, name string) ast.Expr {
	for _, field := range fields.List {
		for _, ident := range field.Names {
			if ident.Name == name {
				return field.Type
			}
		}
	}
	return nil
}

func indexedFieldType(fields *ast.FieldList, index int) ast.Expr {
	for _, field := range fields.List {
		width := max(1, len(field.Names))
		if index < width {
			return field.Type
		}
		index -= width
	}
	return nil
}
