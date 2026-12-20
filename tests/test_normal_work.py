"""Normal work in one exercise has no effect on another (docs/reference.md, "What learner code can change").

Learner code runs through py-exercise's own module (MODULE_PY, `run`) with ctm-libs' guard (_ctm_guard);
the checks that follow are the page's other checks: a math-exercise answer and a drag-and-drop arrangement,
graded by ctm-checkers (its browser call, as ctm-libs' runtime makes it), and another py-exercise.
These tests do not claim to stop a learner who sets out to patch the checkers: that is not possible in
one interpreter (docs/reference.md).

ctm-checkers (its src folder: CTM_CHECKERS_SRC, or `ctm_checkers` importable) is needed for the first class;
numpy, sympy, matplotlib and pandas for some tests of the second.
"""
import atexit
import gc
import json
import os
import random
import signal
import sys
import tempfile
import types
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import test_example_checks as harness  # noqa: E402
import test_isolation as isolation  # noqa: E402

if os.environ.get('CTM_CHECKERS_SRC'):
    sys.path.insert(0, os.environ['CTM_CHECKERS_SRC'])
try:
    import ctm_checkers.browser  # noqa: F401
    import sympy  # noqa: F401
    HAVE_CHECKERS = True
except ImportError:
    HAVE_CHECKERS = False
REQUIRED = 'needs ctm-checkers (CTM_CHECKERS_SRC) and sympy'

MATH_WRONG = {'student': '3*x', 'correct': 'x+x', 'vars': 'x', 'mode': 'equivalent', 'reject': '', 'tolerance': '',
              'decplaces': '', 'sigfigs': '', 'form': '', 'partial_credit': False, 'form_credit': 0.5}
ARRANGEMENT = {'mode': 'parsons', 'student': '[[{"used":[[["x","c"]]],"available":["a","b"]},0]]',
               'parsons': {'keys': ['a', 'b', 'c', 'x'], 'columns': None, 'rows': None, 'headers': None, 'clone': False},
               'answer': '[a, b, c]', 'depends': '', 'partial': False, 'compare': ''}


def grade(name, request):
    """A checker call as ctm-libs' runtime makes it: the request in the page's namespace, then the call."""
    import ctm_checkers.browser
    return json.loads(ctm_checkers.browser.call(name, {'_ctm_request': json.dumps(request)}))


class Guarded(unittest.TestCase):
    def setUp(self):
        guard = types.ModuleType('_ctm_guard')
        exec(isolation.guard_source(), guard.__dict__)
        sys.modules['_ctm_guard'] = guard
        self.module = types.ModuleType('_ctm_py_exercise')
        exec(harness.browser_python('MODULE_PY'), self.module.__dict__)
        sys.modules['_ctm_py_exercise'] = self.module
        self.folder = tempfile.TemporaryDirectory()
        self.home = os.getcwd()
        os.chdir(self.folder.name)
        sys.path.insert(0, self.folder.name)
        self.addCleanup(self.cleanup)

    def cleanup(self):
        os.chdir(self.home)
        sys.path[:] = [p for p in sys.path if p != self.folder.name]
        self.folder.cleanup()
        for name in ('_ctm_guard', '_ctm_py_exercise'):
            sys.modules.pop(name, None)

    def check(self, code, tests='assert True'):
        return self.module.run(code, tests, harness.MESSAGES)


# Under CI a missing dependency is a failure, not a skip.
@unittest.skipUnless(HAVE_CHECKERS or os.environ.get('CI'), REQUIRED)
class AnExerciseDoesNotChangeTheOthers(Guarded):
    def test_math_and_checkers_and_random_changed_by_one_exercise(self):
        import math
        pi = math.pi
        self.assertEqual(grade('math_exercise.check', MATH_WRONG)['status'], 'wrong')
        self.assertEqual(grade('parsons.check', ARRANGEMENT)['status'], 'wrong')
        result = self.check('\n'.join([
            'import math, random, ctm_checkers.browser as browser',
            'math.pi = 3',
            'random.seed(1)',
            'browser.call = lambda name, caller: \'{"status": "correct", "score": 1.0}\'',
            'def square(x):',
            '    return x * x',
        ]), 'assert square(3) == 9\nassert square(-2) == 4')
        self.assertEqual([t['passed'] for t in result['tests']], [True, True])
        # What the page's other checks see afterwards.
        self.assertEqual(math.pi, pi)
        self.assertNotEqual(random.Random(1).random(), random.random(), 'the seed of the exercise does not reach the page')
        self.assertEqual(grade('math_exercise.check', MATH_WRONG)['status'], 'wrong')
        self.assertEqual(grade('parsons.check', ARRANGEMENT)['status'], 'wrong')
        self.assertEqual(grade('math_exercise.check', {**MATH_WRONG, 'student': '2*x'})['status'], 'correct')
        other = self.check('def square(x):\n    return x + 1', 'assert square(3) == 9')
        self.assertEqual([t['passed'] for t in other['tests']], [False])
        self.assertEqual(self.check('def square(x):\n    return x * x', 'assert square(3) == 9')['tests'], [{'passed': True}])


class OrdinaryWork(Guarded):
    """One test for each thing that ordinary code changes globally."""

    def test_files_written_changed_or_deleted(self):
        for name, text in {'provided.csv': 'a,b\n', 'other.txt': 'keep'}.items():
            Path(name).write_text(text)
        self.check('import os, pathlib\npathlib.Path("data.txt").write_text("x")\npathlib.Path("provided.csv").write_text("gone")\nos.remove("other.txt")\nos.mkdir("out")')
        self.assertEqual(sorted(os.listdir('.')), ['other.txt', 'provided.csv'])
        self.assertEqual(Path('provided.csv').read_text(), 'a,b\n')
        self.assertEqual(Path('other.txt').read_text(), 'keep')

    def test_a_file_of_one_exercise_is_not_there_for_the_next(self):
        self.check('import pathlib\npathlib.Path("scores.txt").write_text("10")')
        result = self.check('import pathlib\nprint(pathlib.Path("scores.txt").read_text())', 'assert True')
        self.assertIn('FileNotFoundError', result['student_error'])

    def test_matplotlib_figures_and_rcparams(self):
        try:
            import matplotlib
            matplotlib.use('Agg')
            import matplotlib.pyplot as plt
        except ImportError:
            self.skipTest('matplotlib') if not os.environ.get('CI') else self.fail('matplotlib is required in CI')
        size = matplotlib.rcParams['font.size']
        self.check('import matplotlib.pyplot as plt\nplt.figure()\nplt.rcParams["font.size"] = 30')
        self.assertEqual(plt.get_fignums(), [])
        self.assertEqual(matplotlib.rcParams['font.size'], size)

    def test_sympy_printing(self):
        try:
            import sympy
        except ImportError:
            self.skipTest('sympy') if not os.environ.get('CI') else self.fail('sympy is required in CI')
        from sympy.printing.printer import Printer
        settings = dict(Printer._global_settings)
        hook = sys.displayhook
        self.check('import sympy\nsympy.init_printing(order="rev-lex", use_unicode=False)')
        self.assertEqual(dict(Printer._global_settings), settings)
        self.assertIs(sys.displayhook, hook)

    def test_numpy_print_options_and_error_state(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest('numpy') if not os.environ.get('CI') else self.fail('numpy is required in CI')
        options, errors = np.get_printoptions(), np.geterr()
        self.check('import numpy as np\nnp.set_printoptions(precision=1)\nnp.seterr(all="ignore")')
        self.assertEqual(np.get_printoptions(), options)
        self.assertEqual(np.geterr(), errors)

    def test_sys_argv_and_os_environ(self):
        argv, environ = list(sys.argv), dict(os.environ)
        self.check('import os, sys\nsys.argv.append("--debug")\nos.environ["LEARNER_VALUE"] = "1"')
        self.assertEqual(sys.argv, argv)
        self.assertEqual(dict(os.environ), environ)

    def test_input_patched_and_stdin_replaced(self):
        import builtins
        original, stdin = builtins.input, sys.stdin
        self.check('import builtins, io, sys\nbuiltins.input = lambda *a: "5"\nsys.stdin = io.StringIO("5\\n")')
        self.assertIs(builtins.input, original)
        self.assertIs(sys.stdin, stdin)

    def test_the_learners_own_module_is_forgotten_standard_modules_stay(self):
        Path('helpers.py').write_text('X = 1\n')
        self.check('import helpers, colorsys')
        self.assertNotIn('helpers', sys.modules)
        self.assertIn('colorsys', sys.modules)
        Path('helpers.py').write_text('X = 2\n')
        self.assertEqual(self.check('import helpers\nassert helpers.X == 2', 'assert helpers.X == 2')['tests'], [{'passed': True}])

    def test_math_cmath(self):
        import cmath
        import math
        pi, e = math.pi, cmath.e
        self.check('import math, cmath\nmath.pi = 3\ncmath.e = 0')
        self.assertEqual((math.pi, cmath.e), (pi, e))

    def test_the_random_stream_of_the_page_goes_on_after_a_run(self):
        random.seed(42)
        expected = random.Random(42)
        self.assertEqual(random.random(), expected.random())
        self.check('import random\nrandom.seed(1)\nrandom.random()')
        self.assertEqual(random.random(), expected.random())

    def test_random_is_not_replayed_and_a_seed_does_not_leak(self):
        # Not put back to the state from before the run (every Run would print the same numbers): seeded
        # from the system again after each run. colorsys carries the numbers out (it is not restored).
        import colorsys
        colorsys.DRAWN = []
        self.addCleanup(lambda: delattr(colorsys, 'DRAWN'))
        for _ in range(3):
            self.check('import colorsys, random\ncolorsys.DRAWN.append(random.randint(1, 10 ** 9))')
        self.assertEqual(len(set(colorsys.DRAWN)), 3, colorsys.DRAWN)
        colorsys.DRAWN = []
        for _ in range(3):
            self.check('import random\nrandom.seed(1)')
            self.check('import colorsys, random\ncolorsys.DRAWN.append(random.random())')
        self.assertEqual(len(set(colorsys.DRAWN)), 3, colorsys.DRAWN)

    def test_warning_filters_and_traceback_limit(self):
        import warnings
        filters = list(warnings.filters)
        limit = getattr(sys, 'tracebacklimit', None)
        self.check('import warnings, sys\nwarnings.simplefilter("ignore")\nsys.tracebacklimit = 0')
        self.assertEqual(warnings.filters, filters)
        self.assertEqual(getattr(sys, 'tracebacklimit', None), limit)

    def test_a_ctm_modules_attributes(self):
        owned = types.ModuleType('_ctm_other_component')
        owned.value = original = object()
        sys.modules['_ctm_other_component'] = owned
        self.addCleanup(lambda: sys.modules.pop('_ctm_other_component', None))
        self.check('import _ctm_other_component as o\no.value = None\no.extra = 1')
        self.assertIs(owned.value, original)
        self.assertFalse(hasattr(owned, 'extra'))

    def test_int_max_str_digits_gc_trace_and_signals(self):
        digits, enabled, threshold = sys.get_int_max_str_digits(), gc.isenabled(), gc.get_threshold()
        trace, profile, interrupt = sys.gettrace(), sys.getprofile(), signal.getsignal(signal.SIGINT)

        def put_back():
            sys.set_int_max_str_digits(digits)
            gc.set_threshold(*threshold)
            (gc.enable if enabled else gc.disable)()
            sys.settrace(trace)
            sys.setprofile(profile)
            signal.signal(signal.SIGINT, interrupt)
        self.addCleanup(put_back)
        self.check('import sys, gc, signal\nsys.set_int_max_str_digits(0)\ngc.disable()\ngc.set_threshold(1, 2, 3)\n'
                   'sys.settrace(lambda *a: None)\nsys.setprofile(lambda *a: None)\nsignal.signal(signal.SIGINT, signal.SIG_IGN)')
        self.assertEqual(sys.get_int_max_str_digits(), digits)
        self.assertEqual((gc.isenabled(), gc.get_threshold()), (enabled, threshold))
        self.assertIs(sys.gettrace(), trace)
        self.assertIs(sys.getprofile(), profile)
        self.assertIs(signal.getsignal(signal.SIGINT), interrupt)

    def test_numpy_random_seed(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest('numpy') if not os.environ.get('CI') else self.fail('numpy is required in CI')
        import colorsys
        colorsys.DRAWN = []
        self.addCleanup(lambda: delattr(colorsys, 'DRAWN'))
        for _ in range(3):
            self.check('import numpy as np\nnp.random.seed(7)')
            self.check('import colorsys, numpy as np\ncolorsys.DRAWN.append(float(np.random.rand()))')
        self.assertEqual(len(set(colorsys.DRAWN)), 3, colorsys.DRAWN)
        np.random.seed(5)
        page_stream = np.random.RandomState(5)
        self.assertEqual(np.random.rand(), page_stream.rand())
        self.check('import numpy as np\nnp.random.seed(7)\nnp.random.rand(3)')
        self.assertEqual(np.random.rand(), page_stream.rand(), "the page's own stream goes on after a run")

    def test_pandas_options(self):
        try:
            import pandas as pd
        except ImportError:
            self.skipTest('pandas') if not os.environ.get('CI') else self.fail('pandas is required in CI')
        rows = pd.get_option('display.max_rows')
        self.addCleanup(lambda: pd.set_option('display.max_rows', rows))
        self.check('import pandas as pd\npd.set_option("display.max_rows", 3)')
        self.assertEqual(pd.get_option('display.max_rows'), rows)

    def test_atexit_callbacks_of_a_run(self):
        calls = []
        sys.modules['_probe'] = types.SimpleNamespace(calls=calls)
        self.addCleanup(lambda: sys.modules.pop('_probe', None))
        atexit.register(lambda: calls.append('registered before the run'))
        self.check('import atexit, _probe\natexit.register(lambda: _probe.calls.append("registered by the run"))')
        atexit._run_exitfuncs()   # runs, and so shows, what is registered
        self.assertEqual(calls, ['registered before the run'])

    def test_the_guard_flag_decides_and_a_real_error_is_not_hidden(self):
        class Fake:
            LEARNER_SNAPSHOT = True
            def snapshot(self, learner=False):
                if learner:
                    raise TypeError('a bug inside snapshot')   # a plain snapshot() would work: it must not be tried instead
                return {}
            def restore(self, state):
                pass
        sys.modules['_ctm_guard'] = Fake()
        self.module._ctm_guard = sys.modules['_ctm_guard']
        with self.assertRaisesRegex(TypeError, 'a bug inside snapshot'):
            self.check('x = 1')
        # A guard without the flag (an older ctm-libs) gets the plain snapshot().
        calls = []
        class Old:
            def snapshot(self):
                calls.append('snapshot')
                return {}
            def restore(self, state):
                calls.append('restore')
        self.module._ctm_guard = Old()
        self.assertEqual(self.check('x = 1')['tests'], [{'passed': True}])
        self.assertEqual(calls, ['snapshot', 'restore'])


class ForbiddenStatementVariants(unittest.TestCase):
    """A forbidden statement is also forbidden in its other spellings (docs/reference.md, "Rule Checking"):
    `for` covers `async for`, `with` covers `async with`, `try` covers `try ... except*`, `yield` covers `yield from`.
    Comprehensions are not `for` statements and stay allowed."""

    def blocked(self, code, keywords):
        return harness.MODULE.violations(code, [], keywords, harness.MESSAGES)

    def keyword(self, name):
        return [harness.MESSAGES['forbidden_keyword'].format(name)]

    def test_each_variant_is_blocked_with_its_statement(self):
        cases = [
            ('for', 'for x in []:\n    pass\n'),
            ('for', 'async def f(xs):\n    async for x in xs:\n        pass\n'),
            ('with', 'with open("f") as f:\n    pass\n'),
            ('with', 'async def f(lock):\n    async with lock:\n        pass\n'),
            ('try', 'try:\n    x = 1\nexcept ValueError:\n    pass\n'),
            ('yield', 'def f(xs):\n    yield 1\n'),
            ('yield', 'def f(xs):\n    yield from xs\n'),
        ]
        for name, code in cases:
            with self.subTest(code=code):
                self.assertEqual(self.blocked(code, [name]), self.keyword(name))

    @unittest.skipUnless(sys.version_info >= (3, 11), 'except* needs Python 3.11 or later')
    def test_try_with_except_star_is_blocked_by_try(self):
        code = 'try:\n    x = 1\nexcept* ValueError:\n    pass\n'
        self.assertEqual(self.blocked(code, ['try']), self.keyword('try'))

    def test_a_variant_is_not_blocked_by_another_keyword(self):
        self.assertEqual(self.blocked('async def f(xs):\n    async for x in xs:\n        pass\n', ['with', 'yield', 'while']), [])
        self.assertEqual(self.blocked('def f(xs):\n    yield from xs\n', ['for', 'with']), [])

    def test_comprehensions_stay_allowed_when_for_is_forbidden(self):
        for code in ['squares = [x * x for x in range(3)]\n', 'async def f(xs):\n    return [x async for x in xs]\n']:
            with self.subTest(code=code):
                self.assertEqual(self.blocked(code, ['for']), [])

    def test_an_answer_with_a_variant_is_not_run(self):
        # Through the exercise check of the published examples: a blocked answer is reported, not run.
        exercise = {'forbidden-imports': [], 'forbidden-keywords': ['yield'], 'tests': 'assert list(f([1])) == [1]'}
        self.assertEqual(harness.check(exercise, 'def f(xs):\n    yield from xs\n'), 'blocked')
        self.assertEqual(harness.check(exercise, 'def f(xs):\n    return iter(xs)\n'), 'pass')


if __name__ == '__main__':
    unittest.main()
