"""The render-time checks of `## RIGHT ##` and `## WRONG ##` (_extensions/py-exercise/render_checks.py)."""
import importlib.util
import json
import os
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
    return render_checks.check_exercise(exercise(**kwargs))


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

    def test_a_looping_answer_ends_at_the_time_limit_and_the_next_answer_is_still_judged(self):
        loop = 'def add(a, b):\n    while True:\n        pass'
        with mock.patch.dict(os.environ, {'PY_EXERCISE_CHECK_SECONDS': '2'}):
            looping_mistake = check(wrong=[loop, 'def add(a, b):\n    return a + b + 0'])
            looping_model = check(right=loop, wrong=[])
        self.assertEqual(len(looping_mistake['problems']), 1)
        self.assertIn('typical mistake 2', looping_mistake['problems'][0])  # 1 (the loop) is rejected, 2 passes
        self.assertIn('did not finish within 2 seconds', looping_model['problems'][0])

    def test_an_answer_that_kills_its_process_or_floods_the_output_is_reported_not_a_crash(self):
        for code in ('import os\nos._exit(0)', 'while True:\n    print("x" * 1000)', 'import sys\nsys.__stdout__.write("junk")\nraise SystemExit'):
            with self.subTest(code=code):
                with mock.patch.dict(os.environ, {'PY_EXERCISE_CHECK_SECONDS': '20'}):
                    self.assertEqual(check(right=ADD, wrong=[code])['problems'], [])

    def test_one_answer_cannot_change_how_the_next_is_judged(self):
        patch = 'import builtins\nbuiltins.abs = None\nimport math\nmath.pi = 3\ndef add(a, b):\n    return a - b'
        self.assertEqual(check(right=ADD, wrong=[patch, 'def add(a, b):\n    return a - b'])['problems'], [])
        self.assertEqual(check(right=ADD, wrong=['def add(a, b):\n    return a - b'])['problems'], [])

    def test_messages_have_one_full_stop_and_no_empty_detail(self):
        flood = check(right='raise KeyboardInterrupt')['problems'][0]
        self.assertTrue(flood.endswith('KeyboardInterrupt.'), flood)
        message = check(right='raise ValueError("no more.")')['problems'][0]
        self.assertTrue(message.endswith('ValueError: no more.') and not message.endswith('..'), message)
        loud = check(right='while True:\n    print("x" * 1000)')['problems'][0]
        self.assertNotIn('..', loud)

    @unittest.skipUnless(os.name == 'posix' and subprocess.run(['sh', '-c', 'command -v pgrep'], capture_output=True).returncode == 0, 'needs POSIX and pgrep')
    def test_a_process_started_by_an_answer_does_not_fail_the_answer_or_make_it_wait_and_is_stopped(self):
        import time
        background = 'import subprocess\nsubprocess.Popen(["sleep", "31.7"])\n' + ADD
        with mock.patch.dict(os.environ, {'PY_EXERCISE_CHECK_SECONDS': '60'}):
            started = time.time()
            self.assertEqual(check(right=background)['problems'], [])
            elapsed = time.time() - started
        self.assertLess(elapsed, 20, 'the verdict is used as soon as it is written, not after the time limit')
        self.assertNotEqual(subprocess.run(['pgrep', '-f', 'sleep 31.7'], capture_output=True).returncode, 0, 'the background process is gone')

    def test_an_answer_that_writes_the_marker_text_is_not_cut_short(self):
        marker = 'import os, time\nos.write(1, %r)\ntime.sleep(1)\n' % render_checks.RESULT_MARK.encode()
        with mock.patch.dict(os.environ, {'PY_EXERCISE_CHECK_SECONDS': '20'}):
            self.assertEqual(check(right=marker + ADD)['problems'], [])

    def test_the_verdict_is_the_complete_line_after_the_last_marker(self):
        mark, verdict = render_checks.RESULT_MARK, '["pass", []]\n'
        self.assertEqual(render_checks.parse_verdict('junk' + mark + verdict), ('pass', []))
        self.assertEqual(render_checks.parse_verdict(mark + verdict + 'tick\ntick\n'), ('pass', []), 'output after the verdict')
        self.assertEqual(render_checks.parse_verdict(mark + 'x' + mark + verdict + 'tick'), ('pass', []), 'the last marker counts')
        self.assertIsNone(render_checks.parse_verdict('junk' + mark), 'a bare marker is not a verdict')
        self.assertIsNone(render_checks.parse_verdict(mark + '["pass", []]'), 'no newline yet')
        self.assertIsNone(render_checks.parse_verdict(mark + 'not json\n'))

    @unittest.skipUnless(os.name == 'posix', 'needs POSIX')
    def test_output_written_after_the_verdict_does_not_break_it(self):
        chatter = ('import subprocess, sys, time\nsubprocess.Popen([sys.executable, "-c", "import os, time\\n'
                   'while True:\\n    os.write(1, b\'tick\\\\n\')\\n    time.sleep(0.0005)"])\ntime.sleep(0.2)\n')
        with mock.patch.dict(os.environ, {'PY_EXERCISE_CHECK_SECONDS': '30'}):
            self.assertEqual(check(right=chatter + ADD, wrong=[chatter + 'def add(a, b):\n    return a - b'])['problems'], [])
            problems = check(right=chatter + ADD, wrong=[chatter + ADD])['problems']
        self.assertEqual(len(problems), 1)
        self.assertIn('passes all tests', problems[0])

    def grade_in_fresh_process(self, code):
        """(verdict, peak memory in MB) of one answer, measured in a Python process of its own."""
        script = ('import json, resource, sys\nsys.path.insert(0, %r)\nimport render_checks\n'
                  'v = render_checks.grade(json.loads(sys.argv[1]), sys.argv[2])\n'
                  'print(json.dumps([v, resource.getrusage(resource.RUSAGE_SELF).ru_maxrss]))\n') % str(SCRIPT.parent)
        done = subprocess.run([sys.executable, '-c', script, json.dumps(exercise()), code], capture_output=True, text=True,
                              env=dict(os.environ, PY_EXERCISE_CHECK_SECONDS='4'), timeout=120)
        verdict, peak = json.loads(done.stdout)
        return verdict, (peak / 1048576 if sys.platform == 'darwin' else peak / 1024)

    @unittest.skipUnless(os.name == 'posix', 'needs POSIX')
    def test_a_flood_of_output_on_the_real_streams_stays_bounded(self):
        verdict, peak = self.grade_in_fresh_process('import os\nwhile True:\n    os.write(1, b"x" * 65536)')
        self.assertEqual(verdict, ['error', ['it produced too much output']])
        self.assertLess(peak, 250, 'peak memory in MB')
        verdict, peak = self.grade_in_fresh_process('import sys\nwhile True:\n    sys.stderr.write("e" * 65536)')
        self.assertEqual(verdict[0], 'error')
        self.assertIn('did not finish within 4 seconds', verdict[1][0])
        self.assertLess(peak, 250, 'peak memory in MB')

    def test_a_reformatted_py_exercise_js_gives_a_clear_error(self):
        import tempfile
        with tempfile.TemporaryDirectory() as folder:
            runtime = Path(folder) / 'py-exercise.js'
            runtime.write_text('var other = [];\n')
            with self.assertRaisesRegex(RuntimeError, 'MODULE_PY was not found'):
                render_checks.browser_python('MODULE_PY', runtime)

    def test_the_script_reads_a_request_and_answers_in_json(self):
        done = subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps({'exercises': [exercise()]}).encode(), capture_output=True)
        self.assertEqual(json.loads(done.stdout)['results'][0]['problems'], [])
        broken = subprocess.run([sys.executable, str(SCRIPT)], input=b'not json', capture_output=True)
        self.assertIn('error', json.loads(broken.stdout))


if __name__ == '__main__':
    unittest.main()
