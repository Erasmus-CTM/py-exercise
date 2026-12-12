"""Normal work in one exercise has no effect on another (docs/reference.md, "What learner code can change").

Learner code runs through py-exercise's own module (MODULE_PY, `run`) with ctm-libs' guard (_ctm_guard);
the checks that follow are the page's other checks: a math-exercise answer and a drag-and-drop arrangement,
graded by ctm-checkers (its browser call, as ctm-libs' runtime makes it), and another py-exercise.
These tests do not claim to stop a learner who sets out to patch the checkers: that is not possible in
one interpreter (docs/reference.md).

ctm-checkers (its src folder: CTM_CHECKERS_SRC, or `ctm_checkers` importable) is needed for the first class;
numpy, sympy and matplotlib for some tests of the second.
"""
import json
import os
import random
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
        random.seed(7)
        drawn = random.getstate()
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
        self.assertEqual(random.getstate(), drawn)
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

    def test_math_cmath_and_random(self):
        import cmath
        import math
        random.seed(3)
        state, pi, e = random.getstate(), math.pi, cmath.e
        self.check('import math, cmath, random\nmath.pi = 3\ncmath.e = 0\nrandom.seed(1)')
        self.assertEqual((math.pi, cmath.e, random.getstate()), (pi, e, state))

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


if __name__ == '__main__':
    unittest.main()
