"""The published task must test both its stated output and return value."""
import contextlib
import importlib.util
import io
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
# The tests are graded as on the page: by the browser's Python (MODULE_PY), which gives them check().
_spec = importlib.util.spec_from_file_location('render_checks', ROOT / '_extensions/py-exercise/render_checks.py')
render_checks = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(render_checks)
MODULE = render_checks.browser_module()


class GreetingExampleTests(unittest.TestCase):
    def test_authored_checks_enforce_both_requirements(self):
        block = next(block for block in re.findall(r'```\{\.?py-exercise\}\n(.*?)\n```', (ROOT/'example-en.qmd').read_text(), re.S)
                     if '#| label: greet\n' in block)
        checks = block.split('## TESTS ##', 1)[1]
        implementations = [
            ('correct', 'message = f"Hello, {name}!"\n    print(message)\n    return message', True),
            ('silent', 'return f"Hello, {name}!"', False),
            ('print only', 'print(f"Hello, {name}!")', False),
            ('duplicate output', 'print(f"Hello, {name}!")\n    print(f"Hello, {name}!")\n    return f"Hello, {name}!"', False),
        ]
        for name, body, expected in implementations:
            with self.subTest(name=name):
                with contextlib.redirect_stdout(io.StringIO()):
                    result = MODULE.run('def greet(name):\n    ' + body, checks, render_checks.MESSAGES)
                self.assertIsNone(result['student_error'])
                passed = bool(result['tests']) and all(test['passed'] for test in result['tests'])
                self.assertEqual(passed, expected)


if __name__ == '__main__':
    unittest.main()
