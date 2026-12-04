import ast
from pathlib import Path
import sys
import tempfile
import unittest

from style import Style, inspect_file


class PythonFormatterTest(unittest.TestCase):
    def inspect(
        self,
        source,
        write=True,
        max_width=120,
    ):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "sample.py").write_bytes(source.encode("utf-8"))
            return inspect_file(root, "sample.py", write, Style(max_width=max_width))

    def assertFormats(
        self,
        source,
        expected,
        max_width=120,
    ):
        result = self.inspect(source, max_width=max_width)
        self.assertEqual(result["diagnostics"], [])
        self.assertEqual(result.get("output"), expected)
        self.assertEqual(ast.dump(ast.parse(source)), ast.dump(ast.parse(expected)))
        self.assertNotIn("output", self.inspect(expected, max_width=max_width))

    def test_check_preserves_source_and_locates_parameters(self):
        result = self.inspect("def f(a, b, c): pass\n", write=False)
        self.assertNotIn("output", result)
        self.assertEqual([issue["column"] for issue in result["diagnostics"]], [7, 10, 13, 14])
        self.assertEqual({issue["rule"] for issue in result["diagnostics"]}, {"python-parameters"})

    def test_short_definitions_and_direct_receivers_are_unchanged(self):
        source = (
            "def pair(a, b): return a, b\n"
            "class Example:\n"
            "    def one(self, a, b): pass\n"
            "    @classmethod\n"
            "    def two(cls, a, b): pass\n"
        )
        result = self.inspect(source)
        self.assertEqual(result["diagnostics"], [])
        self.assertNotIn("output", result)

    def test_class_methods_and_nested_functions(self):
        source = (
            "class Example:\n"
            "    async def one(self, a, b, c): pass\n"
            "    def outer(self):\n"
            "        def inner(self, a, b): pass\n"
        )
        expected = (
            "class Example:\n"
            "    async def one(\n        self,\n        a,\n        b,\n        c\n    ): pass\n"
            "    def outer(self):\n"
            "        def inner(\n            self,\n            a,\n            b\n        ): pass\n"
        )
        self.assertFormats(source, expected)

    def test_annotations_nested_defaults_and_unicode_offsets(self):
        source = 'def 配置(甲: tuple[int, str], 乙=("中文", [1, 2]), 丙=lambda x, y=1: x + y): pass\n'
        expected = (
            'def 配置(\n'
            '    甲: tuple[int, str],\n'
            '    乙=("中文", [1, 2]),\n'
            '    丙=lambda x, y=1: x + y\n'
            '): pass\n'
        )
        self.assertFormats(source, expected)

    def test_calling_convention_markers_and_comments_remain_in_place(self):
        source = "def f(first, /, second=1, *, third=None, **kw):  # retained\n    pass\n"
        expected = (
            "def f(\n    first, /,\n    second=1, *,\n    third=None,\n    **kw\n):  # retained\n    pass\n"
        )
        self.assertFormats(source, expected)
        self.assertFormats(
            "def f(\n    a,\n    b,\n    c,\n    /,): pass\n",
            "def f(\n    a,\n    b,\n    c,\n    /,\n): pass\n",
        )

    def test_multiline_default_places_following_parameter_on_own_line(self):
        self.assertFormats(
            "def f(\n    a,  # first\n    b=(\n        2\n    ), c=3, # third\n):\n    pass\n",
            "def f(\n    a,  # first\n    b=(\n        2\n    ),\n    c=3, # third\n):\n    pass\n",
        )

    def test_crlf_and_trailing_commas_are_preserved(self):
        self.assertFormats(
            "def f(a, b, *args, **kwargs,):\r\n    pass\r\n",
            "def f(\r\n    a,\r\n    b,\r\n    *args,\r\n    **kwargs,\r\n):\r\n    pass\r\n",
        )

    @unittest.skipIf(sys.version_info < (3, 12), "Python 3.12 adds generic function syntax")
    def test_generic_header(self):
        self.assertFormats(
            "async def f[T: tuple[int, str]](a: T, b: str, c: bool): pass\n",
            "async def f[T: tuple[int, str]](\n    a: T,\n    b: str,\n    c: bool\n): pass\n",
        )

    def test_dense_calls_and_collections_with_non_atomic_width(self):
        source = "x = some_func([first_argument, second_argument, third_argument], fourth_argument)\n"
        expected = (
            "x = some_func(\n"
            "    [\n        first_argument,\n        second_argument,\n        third_argument\n    ],\n"
            "    fourth_argument\n)\n"
        )
        self.assertFormats(source, expected, max_width=40)

    def test_debug_f_string_content_is_unchanged(self):
        source = 'x = f"{function_with_a_long_name(argument_one,argument_two)=}"\n'
        self.assertNotIn("output", self.inspect(source, max_width=30))

    def test_invalid_source_reports_error_without_rewriting(self):
        result = self.inspect("def f(a, b, c:\n")
        self.assertEqual(result["diagnostics"][0]["rule"], "parse")
        self.assertEqual(result["diagnostics"][0]["line"], 1)
        self.assertNotIn("output", result)


if __name__ == "__main__":
    unittest.main()
