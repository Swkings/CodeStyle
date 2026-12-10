import com.sun.source.tree.AnnotationTree;
import com.sun.source.tree.BinaryTree;
import com.sun.source.tree.CaseTree;
import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.DoWhileLoopTree;
import com.sun.source.tree.EnhancedForLoopTree;
import com.sun.source.tree.ForLoopTree;
import com.sun.source.tree.IfTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.LabeledStatementTree;
import com.sun.source.tree.MethodInvocationTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.ModifiersTree;
import com.sun.source.tree.NewClassTree;
import com.sun.source.tree.StatementTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.tree.WhileLoopTree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import com.sun.source.util.Trees;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.StringJoiner;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;

class JavaStyle {

    private record Options(
            boolean write,
            long minParameters,
            long minArguments,
            boolean sortImports,
            boolean blankAfterType,
            long maxWidth,
            long tabWidth,
            int indentWidth,
            int continuationIndent,
            boolean ownLineAnnotations,
            String mode
    ) {
        static Options from(String header) {
            String[] fields = header.split("\\|", -1);
            return new Options(
                    Boolean.parseBoolean(fields[0]),
                    Long.parseLong(fields[1]),
                    Long.parseLong(fields[2]),
                    Boolean.parseBoolean(fields[3]),
                    Boolean.parseBoolean(fields[4]),
                    Long.parseLong(fields[5]),
                    Long.parseLong(fields[6]),
                    Integer.parseInt(fields[7]),
                    Integer.parseInt(fields[8]),
                    Boolean.parseBoolean(fields[9]),
                    fields[10]
            );
        }
    }

    private record Issue(
            int line,
            int column,
            String rule,
            String message
    ) {
        String json() {
            return "{\"line\":" + line + ",\"column\":" + column +
                    ",\"rule\":" + quote(rule) + ",\"message\":" + quote(message) + "}";
        }
    }

    private record Unit(
            int first,
            int startByte,
            int last,
            int endByte,
            boolean needsStatement
    ) {
        String json() {
            return "{\"first\":" + first + ",\"startByte\":" + startByte +
                    ",\"last\":" + last + ",\"endByte\":" + endByte +
                    ",\"needsStatement\":" + needsStatement + "}";
        }
    }

    private record Token(
            String text,
            int start,
            int end,
            boolean comment,
            boolean literal
    ) {}
    private record Edit(
            int start,
            int end,
            String value,
            Issue issue
    ) {}
    private record Scope(
            String braceIndent,
            String bodyIndent,
            int parens
    ) {}
    private record Breaks(int priority, List<Edit> edits) {}

    private record Parse(
            CompilationUnitTree tree,
            SourcePositions positions,
            List<Issue> issues
    ) {
        List<String> imports() {
            return tree.getImports().stream().map(ImportTree::toString).sorted().toList();
        }

        boolean sameSyntax(Parse other) {
            return other.issues.isEmpty() &&
                    imports().equals(other.imports()) &&
                    String.valueOf(tree.getPackage()).equals(String.valueOf(other.tree.getPackage())) &&
                    String.valueOf(tree.getModule()).equals(String.valueOf(other.tree.getModule())) &&
                    tree.getTypeDecls().toString().equals(other.tree.getTypeDecls().toString());
        }

        int start(Tree node) {
            return (int) positions.getStartPosition(tree, node);
        }

        int end(Tree node) {
            return (int) positions.getEndPosition(tree, node);
        }
    }

    private static Parse parse(String source, StandardJavaFileManager files) throws Exception {
        var content = new SimpleJavaFileObject(URI.create("mem:///Source.java"), JavaFileObject.Kind.SOURCE) {
            @Override
            public CharSequence getCharContent(boolean ignoreEncodingErrors) {
                return source;
            }
        };
        var diagnostics = new DiagnosticCollector<JavaFileObject>();
        var compiler = ToolProvider.getSystemJavaCompiler();
        var task = (JavacTask) compiler.getTask(
                null,
                files,
                diagnostics,
                List.of("-proc:none"),
                null,
                List.of(content)
        );
        var tree = task.parse().iterator().next();
        var issues = diagnostics.getDiagnostics().stream()
                .filter(diagnostic -> diagnostic.getKind() == Diagnostic.Kind.ERROR)
                .map(diagnostic -> new Issue(
                        (int) Math.max(1, diagnostic.getLineNumber()),
                        (int) Math.max(1, diagnostic.getColumnNumber()),
                        "parse",
                        diagnostic.getMessage(Locale.ROOT)
                ))
                .toList();
        return new Parse(
                tree,
                Trees.instance(task).getSourcePositions(),
                issues
        );
    }

    private static final class Source {

        final String text;
        final String newline;
        final List<Integer> lines = new ArrayList<>();
        final List<Token> tokens = new ArrayList<>();
        final Map<Integer, Integer> pairs = new HashMap<>();

        Source(String text) {
            this.text = text;
            this.newline = text.contains("\r\n") ? "\r\n" : "\n";
            lines.add(0);
            for (int i = 0; i < text.length(); i++) {
                if (text.charAt(i) == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') {
                    i++;
                    lines.add(i + 1);
                } else if (text.charAt(i) == '\r' || text.charAt(i) == '\n') {
                    lines.add(i + 1);
                }
            }
            var opening = new ArrayDeque<Integer>();
            for (int i = 0; i < text.length();) {
                int start = i;
                char c = text.charAt(i);
                if (Character.isWhitespace(c)) {
                    i++;
                    continue;
                }
                boolean comment = text.startsWith("//", i) || text.startsWith("/*", i);
                boolean literal = c == '"' || c == 39;
                if (text.startsWith("//", i)) {
                    i = lineEnd(line(i));
                } else if (text.startsWith("/*", i)) {
                    int close = text.indexOf("*/", i + 2);
                    i = close < 0 ? text.length() : close + 2;
                } else if (literal) {
                    i = literalEnd(i, text.startsWith("\"\"\"", i) ? "\"\"\"" : String.valueOf(c));
                } else if (Character.isJavaIdentifierPart(text.codePointAt(i))) {
                    do {
                        i += Character.charCount(text.codePointAt(i));
                    } while (i < text.length() && Character.isJavaIdentifierPart(text.codePointAt(i)) &&
                            !Character.isWhitespace(text.codePointAt(i)));
                } else {
                    i += text.startsWith("&&", i) || text.startsWith("||", i) ? 2 : 1;
                }
                String spelling = text.substring(start, i);
                int index = tokens.size();
                tokens.add(new Token(
                        spelling,
                        start,
                        i,
                        comment,
                        literal
                ));
                if (spelling.equals("(") || spelling.equals("{") || spelling.equals("[")) {
                    opening.push(index);
                } else if (!opening.isEmpty() &&
                        (spelling.equals(")") || spelling.equals("}") || spelling.equals("]"))) {
                            int other = opening.peek();
                            String open = tokens.get(other).text;
                            if ((open.equals("(") && spelling.equals(")")) ||
                                    (open.equals("{") && spelling.equals("}")) ||
                            (open.equals("[") && spelling.equals("]"))) {
                                opening.pop();
                                pairs.put(other, index);
                                pairs.put(index, other);
                            }
                        }
            }
        }

        private int literalEnd(int from, String quote) {
            int i = from + quote.length();
            while (i < text.length()) {
                if (text.charAt(i) == '\\') {
                    i = Math.min(text.length(), i + 2);
                } else if (text.startsWith(quote, i)) {
                    return i + quote.length();
                } else {
                    i++;
                }
            }
            return i;
        }

        int line(int offset) {
            int i = Collections.binarySearch(lines, offset);
            return i >= 0 ? i : -i - 2;
        }

        int lineEnd(int line) {
            if (line + 1 == lines.size()) return text.length();
            int end = lines.get(line + 1) - 1;
            return end > 0 && text.charAt(end) == '\n' && text.charAt(end - 1) == '\r' ? end - 1 : end;
        }

        String indent(int line) {
            int start = lines.get(line);
            int end = start;
            while (end < text.length() && (text.charAt(end) == ' ' || text.charAt(end) == '\t')) end++;
            return text.substring(start, end);
        }

        int at(int offset) {
            int low = 0;
            int high = tokens.size();
            while (low < high) {
                int mid = (low + high) >>> 1;
                if (tokens.get(mid).start < offset) low = mid + 1;
                else high = mid;
            }
            return low;
        }

        int codeBefore(int offset) {
            int index = at(offset) - 1;
            while (index >= 0 && tokens.get(index).comment) index--;
            return index;
        }

        int codeAfter(int offset) {
            int index = at(offset);
            while (index < tokens.size() && tokens.get(index).comment) index++;
            return index;
        }

        boolean is(int index, String spelling) {
            return index >= 0 && index < tokens.size() && tokens.get(index).text.equals(spelling);
        }

        boolean blank(int start, int end) {
            return start <= end && text.substring(start, end).isBlank();
        }

        boolean wide(int line, Options options) {
            long width = 0;
            for (int i = lines.get(line), end = lineEnd(line); i < end;) {
                int rune = text.codePointAt(i);
                i += Character.charCount(rune);
                width += rune == '\t' ? options.tabWidth : 1;
                if (width > options.maxWidth) return true;
            }
            return false;
        }

        Issue issue(
                int offset,
                String rule,
                String message
        ) {
            int line = line(offset);
            return new Issue(
                    line + 1,
                    text.codePointCount(lines.get(line), offset) + 1,
                    rule,
                    message
            );
        }

        Unit unit(
                int start,
                int end,
                boolean needsStatement
        ) {
            int first = line(start);
            int last = line(end);
            return new Unit(
                    first + 1,
                    byteColumn(first, start),
                    last + 1,
                    byteColumn(last, end),
                    needsStatement
            );
        }

        private int byteColumn(int line, int offset) {
            return text.substring(lines.get(line), offset).getBytes(StandardCharsets.UTF_8).length;
        }
    }

    private static final class Layout extends TreePathScanner<Void, Void> {

        final Source source;
        final Parse parse;
        final Options options;
        final List<Edit> changes = new ArrayList<>();
        final List<Unit> units = new ArrayList<>();
        final Map<Integer, Integer> statementStarts = new HashMap<>();
        final Map<Integer, Breaks> widthBreaks = new HashMap<>();
        final Set<BinaryTree> grouped = Collections.newSetFromMap(new IdentityHashMap<>());

        Layout(
                Source source,
                Parse parse,
                Options options
        ) {
            this.source = source;
            this.parse = parse;
            this.options = options;
        }

        private String spaces(int count) {
            // Limit allocations for anomalous project settings.
            if (count > 65_536) throw new IllegalArgumentException("Java indentation exceeds 65536 spaces.");
            return " ".repeat(count);
        }

        private String indent(int offset) {
            return source.indent(source.line(offset)).replace("\t", spaces(options.indentWidth));
        }

        private boolean valid(Tree node) {
            int start = parse.start(node);
            return start >= 0 && parse.end(node) > start && parse.end(node) <= source.text.length();
        }

        private boolean needsStatement(Tree node, Tree parent) {
            return switch (parent) {
                case IfTree tree -> tree.getThenStatement() == node || tree.getElseStatement() == node;
                case ForLoopTree tree -> tree.getStatement() == node;
                case EnhancedForLoopTree tree -> tree.getStatement() == node;
                case WhileLoopTree tree -> tree.getStatement() == node;
                case DoWhileLoopTree tree -> tree.getStatement() == node;
                case LabeledStatementTree tree -> tree.getStatement() == node;
                case null, default -> false;
            };
        }

        private void edit(
                int start,
                int end,
                String text,
                int report,
                String rule,
                String message
        ) {
            if (start >= 0 && start <= end && !source.text.substring(start, end).equals(text)) {
                changes.add(new Edit(
                        start,
                        end,
                        text,
                        source.issue(
                                report,
                                rule,
                                message
                        )
                ));
            }
        }

        // 改动间隙中最后一个注释之后的空白，保留原注释及其归属顺序。
        private Edit gap(
                int from,
                int to,
                String whitespace,
                String rule,
                String message
        ) {
            if (from < 0 || from > to) return null;
            int index = source.at(from);
            while (index < source.tokens.size() && source.tokens.get(index).start < to) {
                Token token = source.tokens.get(index++);
                if (!token.comment || token.end > to) return null;
                from = token.end;
            }
            if (!source.blank(from, to) || source.text.substring(from, to).equals(whitespace)) return null;
            return new Edit(
                    from,
                    to,
                    whitespace,
                    source.issue(
                            to,
                            rule,
                            message
                    )
            );
        }

        private void gapEdit(
                int from,
                int to,
                String whitespace,
                String rule,
                String message
        ) {
            Edit change = gap(
                    from,
                    to,
                    whitespace,
                    rule,
                    message
            );
            if (change != null) changes.add(change);
        }

        private void list(
                List<? extends Tree> items,
                long threshold,
                String rule
        ) {
            if (items.isEmpty() || items.stream().anyMatch(item -> !valid(item))) return;
            int open = source.codeBefore(parse.start(items.getFirst()));
            int close = source.codeAfter(parse.end(items.getLast()));
            if (!source.is(open, "(") || !source.is(close, ")") ||
                    source.pairs.getOrDefault(open, -1) != close) return;
            String base = indent(source.tokens.get(open).start);
            String itemGap = source.newline + base + spaces(options.continuationIndent);
            String message = "参数应逐项换行，结束括号另起一行。";
            var edits = new ArrayList<Edit>();
            int previous = source.tokens.get(open).end;
            for (Tree item : items) {
                int start = parse.start(item);
                if (item != items.getFirst()) {
                    int comma = source.codeAfter(previous);
                    if (!source.is(comma, ",") || source.tokens.get(comma).end > start) return;
                    previous = source.tokens.get(comma).end;
                }
                Edit change = gap(
                        previous,
                        start,
                        itemGap,
                        rule,
                        message
                );
                if (change != null) edits.add(change);
                previous = parse.end(item);
            }
            Edit closing = gap(
                    previous,
                    source.tokens.get(close).start,
                    source.newline + base,
                    rule,
                    message
            );
            if (closing != null) edits.add(closing);
            if (threshold != 0 && items.size() >= threshold) {
                changes.addAll(edits);
            } else {
                for (Edit edit : edits) {
                    int line = source.line(edit.start);
                    if (source.line(edit.end) == line && source.wide(line, options)) {
                        offerWidth(
                                line,
                                0,
                                edits
                        );
                    }
                }
            }
        }

        private void offerWidth(
                int line,
                int priority,
                List<Edit> edits
        ) {
            if (!widthBreaks.containsKey(line) || widthBreaks.get(line).priority < priority) {
                widthBreaks.put(line, new Breaks(priority, edits));
            }
        }

        private void annotationLayout(Tree node, ModifiersTree modifiers) {
            List<? extends AnnotationTree> annotations = modifiers.getAnnotations();
            if (!options.ownLineAnnotations || annotations.isEmpty() ||
                    parse.start(annotations.getFirst()) != parse.start(node)) return;
            String whitespace = source.newline + indent(parse.start(node));
            int previous = parse.start(node);
            for (AnnotationTree annotation : annotations) {
                if (!valid(annotation) || source.codeAfter(previous) != source.at(parse.start(annotation))) break;
                int end = parse.end(annotation);
                int next = source.codeAfter(end);
                if (next >= source.tokens.size()) break;
                gapEdit(
                        end,
                        source.tokens.get(next).start,
                        whitespace,
                        "java-annotations",
                        "声明注解应单独成行。"
                );
                statementStarts.put(source.tokens.get(next).start, 0);
                previous = end;
            }
        }

        @Override
        public Void scan(Tree node, Void unused) {
            if (node != null && valid(node)) {
                TreePath path = getCurrentPath();
                Tree parent = path == null ? null : path.getLeaf();
                boolean statement = node instanceof StatementTree || node instanceof MethodTree ||
                        node instanceof CaseTree || node instanceof ImportTree;
                boolean required = needsStatement(node, parent);
                if (options.mode.equals("comments")) {
                    if (statement && !(node instanceof CaseTree)) {
                        units.add(source.unit(
                                parse.start(node),
                                parse.end(node),
                                required
                        ));
                    }
                } else if (statement && !required) {
                    statementStarts.put(parse.start(node), parent instanceof CaseTree ? 1 : 0);
                }
            }
            return super.scan(node, unused);
        }

        @Override
        public Void visitMethod(MethodTree method, Void unused) {
            if (!options.mode.equals("comments")) {
                var parameters = method.getParameters();
                if (method.getReceiverParameter() != null && options.minParameters != 0 &&
                        parameters.size() >= options.minParameters) {
                            var displayed = new ArrayList<Tree>();
                            displayed.add(method.getReceiverParameter());
                            displayed.addAll(parameters);
                            list(
                                    displayed,
                                    options.minParameters,
                                    "java-parameters"
                            );
                        } else {
                            list(
                                    parameters,
                                    options.minParameters,
                                    "java-parameters"
                            );
                        }
                annotationLayout(method, method.getModifiers());
            }
            return super.visitMethod(method, unused);
        }

        @Override
        public Void visitMethodInvocation(MethodInvocationTree call, Void unused) {
            if (!options.mode.equals("comments")) list(
                    call.getArguments(),
                    options.minArguments,
                    "java-arguments"
            );
            return super.visitMethodInvocation(call, unused);
        }

        @Override
        public Void visitNewClass(NewClassTree call, Void unused) {
            if (!options.mode.equals("comments")) list(
                    call.getArguments(),
                    options.minArguments,
                    "java-arguments"
            );
            return super.visitNewClass(call, unused);
        }

        @Override
        public Void visitClass(ClassTree type, Void unused) {
            if (!options.mode.equals("comments") && valid(type)) {
                annotationLayout(type, type.getModifiers());
                int close = source.codeBefore(parse.end(type));
                int open = source.pairs.getOrDefault(close, -1);
                if (source.is(close, "}") && source.is(open, "{")) {
                    if (type.getKind() == Tree.Kind.RECORD) {
                        int opening = source.tokens.get(open).start;
                        var components = type.getMembers().stream()
                                .filter(member -> member instanceof VariableTree && valid(member) &&
                                        parse.end(member) < opening)
                                .toList();
                        list(
                                components,
                                options.minParameters,
                                "java-parameters"
                        );
                    }
                    if (options.blankAfterType &&
                            getCurrentPath().getParentPath().getLeaf() instanceof CompilationUnitTree &&
                            open + 1 < close) {
                                Token brace = source.tokens.get(open);
                                Token first = source.tokens.get(open + 1);
                                String firstIndent = source.line(brace.start) == source.line(first.start) ?
                                indent(brace.start) + spaces(options.indentWidth) :
                                source.indent(source.line(first.start));
                                gapEdit(
                                        brace.end,
                                        first.start,
                                        source.newline.repeat(2) + firstIndent,
                                        "java-type-body",
                                        "非空顶层类型的开花括号后应留一个空行。"
                                );
                            }
                }
            }
            return super.visitClass(type, unused);
        }

        @Override
        public Void visitVariable(VariableTree variable, Void unused) {
            if (!options.mode.equals("comments") && valid(variable) &&
                    getCurrentPath().getParentPath().getLeaf() instanceof ClassTree owner) {
                        int close = source.codeBefore(parse.end(owner));
                        int open = source.pairs.getOrDefault(close, -1);
                        if (source.is(open, "{") && parse.start(variable) > source.tokens.get(open).start) {
                            annotationLayout(variable, variable.getModifiers());
                        }
                    }
            return super.visitVariable(variable, unused);
        }

        @Override
        public Void visitBinary(BinaryTree node, Void unused) {
            boolean or = node.getKind() == Tree.Kind.CONDITIONAL_OR;
            if (!options.mode.equals("comments") &&
                    (or || node.getKind() == Tree.Kind.CONDITIONAL_AND) && !grouped.contains(node) && valid(node)) {
                        var breaks = new HashMap<Integer, List<Edit>>();
                        String indent = indent(parse.start(node)) + spaces(options.continuationIndent);
                        for (BinaryTree branch = node; branch != null;) {
                            grouped.add(branch);
                            int right = parse.start(branch.getRightOperand());
                            int operator = source.codeBefore(right);
                            if (source.is(operator, or ? "||" : "&&")) {
                                Token token = source.tokens.get(operator);
                                int line = source.line(token.start);
                                if (line == source.line(right) && source.wide(line, options)) {
                                    Edit change = gap(
                                            token.end,
                                            right,
                                            source.newline + indent,
                                            "line-width",
                                            "超宽逻辑表达式应按分支换行。"
                                    );
                                    if (change != null) breaks.computeIfAbsent(line, ignored -> new ArrayList<>()).add(
                                            change
                                    );
                                }
                            }
                            branch = or && branch.getLeftOperand() instanceof BinaryTree left &&
                                    left.getKind() == node.getKind()
                            ? left : null;
                        }
                        int priority = or ? 2 : 1;
                        breaks.forEach((line, edits) -> offerWidth(
                                line,
                                priority,
                                edits
                        ));
                    }
            return super.visitBinary(node, unused);
        }

        private int importGroup(ImportTree item) {
            if (item.isStatic()) return 2;
            String name = item.getQualifiedIdentifier().toString();
            return name.startsWith("java.") || name.startsWith("javax.") ? 1 : 0;
        }

        void imports() {
            var imports = parse.tree.getImports();
            if (!options.sortImports || imports.isEmpty()) return;
            int cursor = 0;
            while (cursor < imports.size()) {
                int first = cursor++;
                // 注释可携带分组含义或说明某条导入，保留其位置作为排序边界。
                while (cursor < imports.size() &&
                        source.blank(parse.end(imports.get(cursor - 1)), parse.start(imports.get(cursor)))) {
                            cursor++;
                        }
                var segment = new ArrayList<>(imports.subList(first, cursor));
                segment.sort(Comparator.comparingInt(this::importGroup)
                        .thenComparing(item -> item.getQualifiedIdentifier().toString()));
                var text = new StringBuilder();
                int group = -1;
                for (ImportTree item : segment) {
                    int nextGroup = importGroup(item);
                    if (!text.isEmpty()) text.append(source.newline.repeat(nextGroup == group ? 1 : 2));
                    text.append(
                            source.text,
                            parse.start(item),
                            parse.end(item)
                    );
                    group = nextGroup;
                }
                int start = parse.start(imports.get(first));
                edit(
                        start,
                        parse.end(imports.get(cursor - 1)),
                        text.toString(),
                        start,
                        "java-imports",
                        "Java 导入应按项目和第三方、java/javax、静态导入分组并排序。"
                );
            }
            if (parse.tree.getPackage() != null) {
                importGap(parse.end(parse.tree.getPackage()), parse.start(imports.getFirst()));
            }
            int end = parse.end(imports.getLast());
            int next = source.at(end);
            if (next < source.tokens.size()) {
                Token token = source.tokens.get(next);
                if (!token.comment || source.line(end) != source.line(token.start)) importGap(end, token.start);
            }
        }

        private void importGap(int from, int to) {
            if (source.blank(from, to)) {
                edit(
                        from,
                        to,
                        source.newline.repeat(2),
                        to,
                        "java-imports",
                        "导入块前后应留一个空行。"
                );
            }
        }

        void indentation() {
            var braces = new ArrayDeque<Scope>();
            int parens = 0;
            int priorLine = -1;
            String currentIndent = "";
            String regular = spaces(options.indentWidth);
            for (Token token : source.tokens) {
                int line = source.line(token.start);
                Scope scope = braces.peek();
                String body = scope == null ? "" : scope.bodyIndent;
                boolean continuation = scope == null ? parens > 0 : parens > scope.parens;
                if (line != priorLine) {
                    currentIndent = source.indent(line);
                    int start = source.lines.get(line);
                    if (source.blank(start, token.start)) {
                        String indent = currentIndent.replace("\t", regular);
                        if (token.text.equals("}") && scope != null) {
                            indent = scope.braceIndent;
                        } else if (!continuation && statementStarts.containsKey(token.start)) {
                            indent = body + regular.repeat(statementStarts.get(token.start));
                        }
                        edit(
                                start,
                                token.start,
                                indent,
                                token.start,
                                "java-indent",
                                "请使用配置的空格缩进。"
                        );
                        currentIndent = indent;
                    }
                    priorLine = line;
                }
                if (token.comment || token.literal) continue;
                switch (token.text) {
                    case "(", "[" -> parens++;
                    case ")", "]" -> parens--;
                    case "{" -> {
                        String anchor = body.length() > currentIndent.length() ? body : currentIndent;
                        braces.push(new Scope(
                                anchor,
                                anchor + regular,
                                parens
                        ));
                    }
                    case "}" -> {
                        if (!braces.isEmpty()) braces.pop();
                    }
                    default -> {}
                }
            }
        }

        void readStyles() {
            scan(parse.tree, null);
            imports();
            indentation();
            trailingWhitespace();
        }

        private void trailingWhitespace() {
            for (int line = 0; line < source.lines.size(); line++) {
                int head = source.lines.get(line);
                int end = source.lineEnd(line);
                int start = end;
                while (start > head &&
                        (source.text.charAt(start - 1) == ' ' || source.text.charAt(start - 1) == '\t')) {
                            start--;
                        }
                if (start == end) continue;
                int preceding = source.at(start) - 1;
                if (preceding >= 0 && source.tokens.get(preceding).end > start) continue;
                edit(
                        start,
                        end,
                        "",
                        start,
                        "java-indent",
                        "请清除行尾空白。"
                );
            }
        }

        String apply() {
            var edits = new ArrayList<>(changes);
            if (edits.isEmpty()) {
                for (Breaks group : widthBreaks.values()) edits.addAll(group.edits);
            }
            edits = new ArrayList<>(edits.stream().distinct().toList());
            edits.sort(
                    Comparator.comparingInt(Edit::start).thenComparing(Comparator.comparingInt(Edit::end).reversed())
            );
            var result = new StringBuilder();
            int previous = 0;
            for (Edit edit : edits) {
                if (edit.start < previous) continue;
                result.append(
                        source.text,
                        previous,
                        edit.start
                ).append(edit.value);
                previous = edit.end;
            }
            return result.append(
                    source.text,
                    previous,
                    source.text.length()
            ).toString();
        }
    }

    private static String inspect(
            String path,
            String original,
            String reference,
            Options options,
            StandardJavaFileManager files
    ) throws Exception {
        String bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
        String text = original.substring(bom.length());
        Source source = new Source(text);
        Parse initial = parse(text, files);
        if (options.mode.equals("comments")) {
            var comments = new StringJoiner(",");
            for (Token token : source.tokens) {
                if (token.comment) comments.add(Integer.toString(source.line(token.start) + 1));
            }
            var units = new StringJoiner(",");
            if (initial.issues.isEmpty() && text.contains("no-cs")) {
                var layout = new Layout(
                        source,
                        initial,
                        options
                );
                layout.scan(initial.tree, null);
                layout.units.forEach(unit -> units.add(unit.json()));
            }
            return result(
                    path,
                    null,
                    List.of(),
                    ",\"commentLines\":[" + comments + "],\"units\":[" + units + "]"
            );
        }
        if (!initial.issues.isEmpty()) return result(
                path,
                null,
                initial.issues,
                ""
        );
        if (reference != null && !original.equals(reference) &&
                !initial.sameSyntax(
                        parse(reference.startsWith("\uFEFF") ? reference.substring(1) : reference, files)
                )) {
                    return result(
                            path,
                            null,
                            List.of(new Issue(
                                    1,
                                    1,
                                    "format-restore",
                                    "恢复片段后 Java 语法结构发生变化。"
                            )),
                            ""
                    );
                }

        Parse current = initial;
        Layout layout = new Layout(
                source,
                current,
                options
        );
        layout.readStyles();
        if (options.write) {
            for (int pass = 0; pass < 40; pass++) {
                String next = layout.apply();
                if (next.equals(text)) break;
                current = parse(next, files);
                if (!initial.sameSyntax(current)) {
                    return result(
                            path,
                            null,
                            List.of(new Issue(
                                    1,
                                    1,
                                    "java-format",
                                    "无法确认 Java 格式化后语义保持一致。"
                            )),
                            ""
                    );
                }
                text = next;
                layout = new Layout(
                        new Source(text),
                        current,
                        options
                );
                layout.readStyles();
            }
        }
        String output = bom + text;
        return result(
                path,
                output.equals(original) ? null : output,
                layout.changes.stream().map(Edit::issue).distinct().toList(),
                ""
        );
    }

    private static String result(
            String path,
            String output,
            List<Issue> issues,
            String extra
    ) {
        var diagnostics = new StringJoiner(",");
        issues.forEach(issue -> diagnostics.add(issue.json()));
        return "{\"path\":" + quote(path) + (output == null ? "" : ",\"output\":" + quote(output)) +
                ",\"diagnostics\":[" + diagnostics + "]" + extra + "}";
    }

    private static String quote(String text) {
        var json = new StringBuilder("\"");
        for (int i = 0; i < text.length(); i++) {
            char character = text.charAt(i);
            switch (character) {
                case '"' -> json.append("\\\"");
                case '\\' -> json.append("\\\\");
                case '\n' -> json.append("\\n");
                case '\r' -> json.append("\\r");
                case '\t' -> json.append("\\t");
                default -> {
                    if (character < 32) json.append(String.format("\\u%04x", (int) character));
                    else json.append(character);
                }
            }
        }
        return json.append('"').toString();
    }

    private static String decode(String line) {
        return new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
    }

    public static void main(String[] args) throws Exception {
        var compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("CodeStyle needs JDK 21 or newer to process Java.");
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        var options = Options.from(input.readLine());
        try (var files = compiler.getStandardFileManager(
                null,
                Locale.ROOT,
                StandardCharsets.UTF_8
        )) {
            var results = new StringJoiner(
                    ",",
                    "{\"files\":[",
                    "]}"
            );
            for (String line; (line = input.readLine()) != null;) {
                String path = decode(line);
                String source = decode(input.readLine());
                String reference = options.mode.equals("verify") ? decode(input.readLine()) : null;
                results.add(inspect(
                        path,
                        source,
                        reference,
                        options,
                        files
                ));
            }
            System.out.print(results);
        }
    }
}
