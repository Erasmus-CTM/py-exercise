"""The render-time checks of `## RIGHT ##` and `## WRONG ##` (_extensions/py-exercise/render_checks.py)."""
import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / '_extensions/py-exercise/render_checks.py'
spec = importlib.util.spec_from_file_location('render_checks', SCRIPT)
render_checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(render_checks)

TESTS = 'assert add(1, 2) == 3\nassert add(0, 0) == 0'
ADD = 'def add(a, b):\n    return a + b'


def exercise(**kwargs):
    base = {'label': 'add', 'tests': TESTS, 'right': ADD, 'wrong': ['def add(a, b):\n    return a - b'],
            'forbidden-imports': [], 'forbidden-keywords': []}
    base.update(kwargs)
    return base


def check(**kwargs):
    return render_checks.check_exercise(render_checks.browser_module(), exercise(**kwargs))


class RenderChecks(unittest.TestCase):
    def test_a_passing_exercise_has_no_problem(self):
        self.assertEqual(check(), {'label': 'add', 'skipped': None, 'problems': []})

    def test_a_failing_model_answer_is_reported_with_the_failing_test(self):
        problems = check(right='def add(a, b):\n    return a * b')['problems']
        self.assertEqual(len(problems), 1)
        self.assertIn('fails test 1', problems[0])

    def test_a_blocked_model_answer_is_reported(self):
        problems = check(right='import math\ndef add(a, b):\n    return a + b', **{'forbidden-imports': ['math']})['problems']
        self.assertIn('blocked by a rule', problems[0])
        self.assertIn("Forbidden import: 'math'", problems[0])

    def test_a_model_answer_with_an_error_is_reported(self):
        self.assertIn('stops with an error', check(right='raise ValueError("no")')['problems'][0])

    def test_a_wrong_answer_that_passes_is_reported(self):
        problems = check(wrong=['def add(a, b):\n    return a - b', 'def add(a, b):\n    return a + b + 0'])['problems']
        self.assertEqual(len(problems), 1)
        self.assertIn('typical mistake 2', problems[0])
        self.assertIn('passes all tests', problems[0])

    def test_a_wrong_answer_that_a_rule_blocks_is_not_a_problem(self):
        self.assertEqual(check(wrong=['import math\ndef add(a, b):\n    return a + b'], **{'forbidden-imports': ['math']})['problems'], [])

    def test_an_exercise_without_a_test_cannot_pass(self):
        self.assertIn('no test', check(tests='')['problems'][0])

    def test_numpy_that_is_not_installed_skips_the_exercise_with_its_name(self):
        numpy_exercise = dict(right='import numpy as np\ndef add(a, b):\n    return int(np.add(a, b))')
        with mock.patch.dict(sys.modules, {'numpy': None}):
            self.assertEqual(check(**numpy_exercise), {'label': 'add', 'skipped': 'numpy', 'problems': []})
        if importlib.util.find_spec('numpy'):
            self.assertEqual(check(**numpy_exercise)['problems'], [])

    def test_the_script_reads_a_request_and_answers_in_json(self):
        done = subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps({'exercises': [exercise()]}).encode(), capture_output=True)
        self.assertEqual(json.loads(done.stdout)['results'][0]['problems'], [])
        broken = subprocess.run([sys.executable, str(SCRIPT)], input=b'not json', capture_output=True)
        self.assertIn('error', json.loads(broken.stdout))


if __name__ == '__main__':
    unittest.main()
