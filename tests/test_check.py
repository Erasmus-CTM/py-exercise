"""check(value, expected, hint=None, *, tol=1e-8): the test case that py-exercise gives the tests.

The checks run through the Python the browser runs (MODULE_PY, read from py-exercise.js), as on the page:
each top-level test statement is one test, graded after the learner's code in the same namespace.
"""
import contextlib
import importlib.util
import io
import json
import os
import random
import re
import unittest
import warnings
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location('render_checks', ROOT / '_extensions/py-exercise/render_checks.py')
render_checks = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(render_checks)
MESSAGES = render_checks.MESSAGES
MODULE = render_checks.browser_module()

try:
    import numpy as np
except ImportError:  # the numpy cases are skipped
    np = None
needs_numpy = unittest.skipUnless(np is not None, 'needs numpy')
try:
    import pandas as pd
except ImportError:  # the pandas cases are skipped
    pd = None
needs_pandas = unittest.skipUnless(pd is not None, 'needs pandas')
try:
    import sympy as sp
except ImportError:  # the SymPy cases are skipped
    sp = None
needs_sympy = unittest.skipUnless(sp is not None, 'needs sympy')

# The learner's code in every case: f returns what it is given; none returns nothing.
CODE = 'def f(x):\n    return x\n\ndef none(*args):\n    pass\n'


def run(tests, code=CODE, messages=MESSAGES, options=None, **names):
    """The test results of `tests` after `code`; `names` are put into the learner's namespace first (values the tests use)."""
    if names:
        code = code + '\n' + '\n'.join('%s = __import__("pickle").loads(%r)' % (name, __import__('pickle').dumps(value)) for name, value in names.items())
    with contextlib.redirect_stdout(io.StringIO()):
        result = MODULE.run(code, tests, messages, options) if options is not None else MODULE.run(code, tests, messages)
    return result


def passes(value, expected, **keywords):
    """Whether check(f(value), expected, ...) passes (both go through the learner's namespace, as values from code would)."""
    extra = ''.join(', %s=%r' % item for item in keywords.items())
    result = run('check(f(value), expected%s)' % extra, value=value, expected=expected)
    assert result['student_error'] is None, result['student_error']
    assert len(result['tests']) == 1, result['tests']
    return result['tests'][0]['passed']


def message(test, code=CODE, messages=MESSAGES, **names):
    result = run(test, code, messages, **names)
    assert result['student_error'] is None, result['student_error']
    (only,) = result['tests']
    assert not only['passed'], test
    return only['message']


def catalogue():
    """ctm-libs' py-exercise catalogue (CTM_LIBS_EXTENSION, else _extensions/ctm-libs or _extensions/*/ctm-libs)."""
    if os.environ.get('CTM_LIBS_EXTENSION'):
        libs = Path(os.environ['CTM_LIBS_EXTENSION'])
    else:
        found = [path for path in [ROOT / '_extensions/ctm-libs', *sorted((ROOT / '_extensions').glob('*/ctm-libs'))] if (path / 'lua/ctm.lua').exists()]
        if not found:
            raise FileNotFoundError('Install ctm-libs first (quarto add Erasmus-CTM/ctm-libs@main --no-prompt), '
                                    'or set CTM_LIBS_EXTENSION to its _extensions/ctm-libs folder.')
        libs = found[0]
    text = (libs / 'locales/py-exercise.js').read_text(encoding='utf-8')
    return json.loads(text.split('/*BEGIN-JSON*/', 1)[1].split('/*END-JSON*/', 1)[0])


class ComparisonRules(unittest.TestCase):
    """The expected value decides what counts as the same."""

    def test_a_bool_is_only_the_same_bool(self):
        self.assertTrue(passes(True, True))
        self.assertFalse(passes(False, True))
        self.assertFalse(passes(1, True), 'a number is not a bool')
        self.assertFalse(passes(True, 1), 'a bool is not a number')
        self.assertFalse(passes(False, 0))
        self.assertFalse(passes(1.0, True))
        self.assertFalse(passes('True', True))

    @needs_numpy
    def test_a_numpy_bool_counts_as_a_bool(self):
        self.assertTrue(passes(np.bool_(True), True))
        self.assertTrue(passes(True, np.bool_(True)))
        self.assertFalse(passes(np.bool_(True), 1))
        self.assertFalse(passes(np.int64(1), True))

    def test_real_numbers_within_the_tolerance(self):
        self.assertTrue(passes(2, 2.0))
        self.assertTrue(passes(2.0, 2))
        self.assertTrue(passes(0.1 + 0.2, 0.3))
        self.assertTrue(passes(Fraction(1, 3), 1 / 3))
        self.assertFalse(passes(2.001, 2))
        self.assertFalse(passes('2', 2), 'a text is not a number')
        self.assertFalse(passes(None, 2))
        self.assertFalse(passes([2], 2))
        self.assertFalse(passes(2 + 0j, 2), 'a complex number is not a real number')

    def test_the_tolerance_is_relative_above_one_and_absolute_below(self):
        self.assertTrue(passes(1e6 + 0.005, 1e6), '0.005 is within 1e-8 of a million')
        self.assertFalse(passes(1e6 + 0.02, 1e6))
        self.assertTrue(passes(5e-9, 0), 'absolute below 1')
        self.assertFalse(passes(2e-8, 0))
        self.assertTrue(passes(0.3 + 5e-9, 0.3))
        self.assertFalse(passes(0.3 + 2e-8, 0.3))

    def test_tol_changes_the_tolerance(self):
        self.assertTrue(passes(3.14, 3.14159, tol=1e-3))
        self.assertFalse(passes(3.14, 3.14159, tol=1e-4))
        self.assertTrue(passes(105, 100, tol=0.05))
        self.assertFalse(passes(106, 100, tol=0.05))
        self.assertTrue(passes(0.001, 0, tol=0.001))
        self.assertFalse(passes(1, 0, tol=0), 'tol=0: exactly')
        self.assertTrue(passes(7, 7, tol=0))

    def test_nan_matches_nan_and_an_infinity_only_itself(self):
        nan, inf = float('nan'), float('inf')
        self.assertTrue(passes(nan, nan))
        self.assertFalse(passes(0.0, nan))
        self.assertFalse(passes(nan, 0.0))
        self.assertTrue(passes(inf, inf))
        self.assertTrue(passes(-inf, -inf))
        self.assertFalse(passes(-inf, inf))
        self.assertFalse(passes(1e308, inf))
        self.assertFalse(passes(inf, 1e308))
        self.assertFalse(passes(nan, inf))
        self.assertTrue(passes([1.0, nan, inf], [1, nan, inf]))

    def test_large_integers_are_compared_without_overflow(self):
        self.assertTrue(passes(10 ** 400, 10 ** 400))
        self.assertFalse(passes(10 ** 400 + 1, 10 ** 400 + 2, tol=0))
        self.assertFalse(passes(10 ** 400, 1.0))

    @needs_numpy
    def test_numpy_numbers_are_numbers(self):
        self.assertTrue(passes(np.float64(0.5), 0.5))
        self.assertTrue(passes(np.float32(0.1), 0.1), 'float32 rounding is far inside the tolerance')
        self.assertTrue(passes(np.int64(3), 3))
        self.assertTrue(passes(3, np.int32(3)))
        self.assertTrue(passes(np.uint8(0), 1e-9))
        self.assertFalse(passes(np.uint8(0), 256), 'no wrap-around in a small integer type')
        self.assertTrue(passes(np.array(2.5), 2.5), 'a 0-d array is its number')
        self.assertTrue(passes(np.float64('nan'), float('nan')))
        self.assertFalse(passes(np.array([2.5]), 2.5), 'an array of one number is not a number')

    def test_complex_numbers_within_the_tolerance(self):
        self.assertTrue(passes(-1 + 1j, -1 + 1j))
        self.assertTrue(passes(complex(-1, 1 + 1e-10), -1 + 1j))
        self.assertFalse(passes(-1 - 1j, -1 + 1j))
        self.assertTrue(passes(2, 2 + 0j), 'a real number is a complex number')
        self.assertTrue(passes(2.0, complex(2, 1e-12)))
        self.assertFalse(passes(True, 1 + 0j), 'a bool is not a number')
        self.assertFalse(passes('1j', 1j))
        self.assertTrue(passes(complex(1, float('inf')), complex(1, float('inf'))))
        self.assertFalse(passes(complex(1, 2), complex(1, float('inf'))))
        self.assertTrue(passes(10 + 10j, 10 + 10.5j, tol=0.05))

    @needs_numpy
    def test_numpy_complex_numbers(self):
        self.assertTrue(passes(np.complex128(-1 + 1j), -1 + 1j))
        self.assertTrue(passes(np.roots([1, 2, 2]), [-1 + 1j, -1 - 1j]))

    def test_lists_and_tuples_are_compared_item_by_item_and_list_or_tuple_does_not_matter(self):
        self.assertTrue(passes([0, 1, 1], [0, 1, 1]))
        self.assertTrue(passes((0, 1, 1), [0, 1, 1]))
        self.assertTrue(passes([0, 1, 1], (0, 1, 1)))
        self.assertTrue(passes([0.1 + 0.2, 1], [0.3, 1]))
        self.assertFalse(passes([0, 1, 2], [0, 1, 1]))
        self.assertFalse(passes([0, 1], [0, 1, 1]))
        self.assertFalse(passes([0, 1, 1, 1], [0, 1, 1]))
        self.assertFalse(passes([True, False], [1, 0]), 'the items follow the rules too')
        self.assertFalse(passes('011', ['0', '1', '1']), 'a text is not a list')
        self.assertFalse(passes({0, 1}, [0, 1]))
        self.assertFalse(passes(range(3), [0, 1, 2]), 'a range is not a list')
        self.assertTrue(passes([], []))
        self.assertTrue(passes((), []))

    def test_nested_lists_need_the_same_shape(self):
        self.assertTrue(passes([[0, 0], [0, 1]], [[0, 0], [0, 1]]))
        self.assertTrue(passes([(0, 0), (0, 1)], ([0, 0], [0, 1])))
        self.assertFalse(passes([[0, 0], [0]], [[0, 0], [0, 1]]))
        self.assertFalse(passes([0, 0, 0, 1], [[0, 0], [0, 1]]))
        self.assertFalse(passes([[0, 0, 0, 1]], [[0, 0], [0, 1]]))
        self.assertTrue(passes([[1e-9, 1], [2, 3]], [[0, 1], [2, 3]]))
        self.assertTrue(passes([1, [2, 'a']], [1, [2, 'a']]), 'items of different kinds')

    @needs_numpy
    def test_numpy_arrays_against_lists_and_arrays(self):
        self.assertTrue(passes(np.array([0, 1, 1]), [0, 1, 1]))
        self.assertTrue(passes([0, 1, 1], np.array([0, 1, 1])))
        self.assertTrue(passes(np.linspace(0, 1, 3), [0, 0.5, 1]))
        self.assertTrue(passes(np.array([[0, 0], [0, 1]]), [[0, 0], [0, 1]]))
        self.assertTrue(passes(np.array([[0.0, 0], [0, 1]]), np.array([[0, 0], [0, 1]])))
        self.assertFalse(passes(np.zeros((2, 3)), np.zeros((3, 2))))
        self.assertFalse(passes(np.zeros(6), np.zeros((2, 3))))
        self.assertFalse(passes(np.array([1, 0], dtype=bool), [1, 0]), 'booleans are not numbers')
        self.assertFalse(passes(np.array([1, 0]), np.array([True, False])))
        self.assertTrue(passes(np.array([True, False]), [True, False]))
        self.assertTrue(passes(np.array(['a', 'b']), ['a', 'b']))
        self.assertTrue(passes(np.array([1.0, np.nan]), np.array([1.0, np.nan])))
        self.assertFalse(passes(np.array([1.0, np.inf]), np.array([1.0, -np.inf])))
        self.assertTrue(passes(np.array([1 + 1j, 2]), [1 + 1j, 2 + 0j]))
        self.assertFalse(passes(np.array([1 + 1j, 2]), [1 + 1j, 2]), 'a real expected item needs a real value, also 2+0j')
        self.assertTrue(passes(np.array([1 + 1j, 2]), np.array([1 + 1j, 2])), 'a complex array expects complex items')
        self.assertFalse(passes(np.array([1 + 1j, 2]), np.array([1.0, 2.0])), 'a complex array is not a real one')
        self.assertTrue(passes(np.array([], dtype=float), []))

    @needs_numpy
    def test_a_numpy_matrix_counts_as_its_array(self):
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', PendingDeprecationWarning)  # NumPy advises arrays; students still meet matrices
            self.assertTrue(passes(np.matrix([[1, 2]]), [[1, 2]]))
            self.assertTrue(passes([[1, 2]], np.matrix([[1, 2]])))
            self.assertTrue(passes(np.matrix([[1, 2], [3, 4]]), np.array([[1, 2], [3, 4]])))
            self.assertFalse(passes(np.matrix([[1, 2]]), [[1, 3]]))
            self.assertFalse(passes(np.matrix([[1, 2]]), [1, 2]), 'a matrix has rows')

    @needs_numpy
    def test_an_empty_list_is_not_an_array_of_empty_rows(self):
        self.assertFalse(passes([], np.zeros((0, 3))))
        self.assertFalse(passes(np.zeros((0, 3)), []))
        self.assertFalse(passes([[]], np.zeros((1, 0, 2))))
        self.assertTrue(passes(np.zeros((0, 3)), np.zeros((0, 3))))
        self.assertTrue(passes([[], []], np.zeros((2, 0))))

    @needs_numpy
    def test_arrays_compared_at_once_agree_with_item_by_item(self):
        rng = random.Random(7)
        kinds = [np.float64, np.int64, np.uint8, np.complex128, np.bool_]
        for _ in range(300):
            want_kind, have_kind = rng.choice(kinds), rng.choice(kinds)
            size = rng.randint(1, 4)
            base = [rng.choice([0, 1, 2, 0.5, 1e-9, np.nan, np.inf, -np.inf]) for _ in range(size)]
            noise = [x + rng.choice([0, 0, 1e-10, 1e-6, 1]) for x in base]
            try:
                with np.errstate(all='ignore'):
                    expected = np.array(base).astype(want_kind)
                    value = np.array(noise).astype(have_kind)
            except (OverflowError, ValueError):
                continue
            tol = rng.choice([1e-8, 1e-3, 0])
            at_once = MODULE._same(value, expected, tol)
            one_by_one = MODULE._same(list(value), list(expected), tol)
            self.assertEqual(at_once, one_by_one, (value, expected, tol))

    def test_dicts_need_the_same_keys_and_values_by_these_rules(self):
        self.assertTrue(passes({'a': 1, 'b': [1, 2]}, {'b': [1.0, 2.0], 'a': 1}))
        self.assertFalse(passes({'a': 1}, {'a': 1, 'b': 2}))
        self.assertFalse(passes({'a': 1, 'b': 2}, {'a': 1}))
        self.assertFalse(passes({'a': True}, {'a': 1}))
        self.assertFalse(passes([('a', 1)], {'a': 1}))
        self.assertTrue(passes({'x': 0.1 + 0.2}, {'x': 0.3}))

    def test_texts_and_none(self):
        self.assertTrue(passes('abc', 'abc'))
        self.assertFalse(passes('abc', 'abd'))
        self.assertFalse(passes(['abc'], 'abc'))
        self.assertFalse(passes(1, '1'))
        self.assertTrue(passes(None, None))
        self.assertFalse(passes(0, None))
        self.assertFalse(passes('', None))

    def test_other_values_are_equal_with_eq(self):
        self.assertTrue(passes({1, 2}, {2, 1}))
        self.assertFalse(passes({1, 2}, {1, 3}))
        self.assertTrue(passes(frozenset({1}), {1}))
        result = run('import decimal\ncheck(decimal.Decimal("0.5"), decimal.Decimal("0.5"))\ncheck(f(range(3)), range(3))')
        self.assertEqual([test['passed'] for test in result['tests']], [True, True, True])

    @needs_sympy
    def test_an_exact_sympy_number_counts_by_its_value_against_a_number(self):
        x = sp.Symbol('x')
        self.assertTrue(passes(sp.sqrt(2), 1.41421356237))
        self.assertTrue(passes(sp.pi, 3.14159265359))
        self.assertTrue(passes([sp.sqrt(2), sp.Rational(1, 2) + sp.pi], [1.41421356237, 3.64159265359]))
        self.assertTrue(passes({'r': sp.sqrt(2)}, {'r': 1.41421356237}))
        self.assertTrue(passes(1 + sp.I, 1 + 1j))
        self.assertTrue(passes(sp.sqrt(-4), 2j))
        self.assertTrue(passes(sp.oo, float('inf')))
        self.assertTrue(passes(sp.Rational(1, 3), 1 / 3), 'as before')
        self.assertFalse(passes(sp.sqrt(2), 1.4142))
        self.assertFalse(passes(sp.I, 0.0), 'a real expected value needs a real result')
        self.assertFalse(passes(sp.sqrt(2), True))
        self.assertFalse(passes(sp.sqrt(2), 'sqrt(2)'))
        self.assertFalse(passes(sp.exp(1000), float('inf')), 'too large for a float, but not infinite')
        self.assertFalse(passes(sp.Integral(x, (x, 0, 1)), 0.5), 'an integral that is not worked out')
        self.assertFalse(passes(sp.Derivative(x ** 2, x).subs(x, 1), 2.0), 'a derivative that is not worked out')
        self.assertFalse(passes(x, 1.0))
        self.assertFalse(passes(2 ** 0.5, sp.sqrt(2)), 'an expected SymPy value asks for that SymPy value')
        self.assertTrue(passes(sp.sqrt(8) / 2, sp.sqrt(2)))

    @needs_pandas
    def test_a_pandas_series_or_dataframe_passes_when_equals_says_so(self):
        self.assertTrue(passes(pd.Series([1, 2]), pd.Series([1, 2])))
        self.assertTrue(passes(pd.Series([1.0, np.nan]), pd.Series([1.0, np.nan])))
        self.assertTrue(passes(pd.DataFrame({'a': [1], 'b': ['x']}), pd.DataFrame({'a': [1], 'b': ['x']})))
        self.assertFalse(passes(pd.Series([1, 3]), pd.Series([1, 2])))
        self.assertFalse(passes(pd.Series([1, 2], index=[1, 2]), pd.Series([1, 2])), 'the index too')
        self.assertFalse(passes(pd.Series([1, 2]), pd.Series([1.0, 2.0])), 'no tolerance, and the same dtype')
        self.assertFalse(passes(pd.Series([1, 2]), [1, 2]), 'a Series is not a list')
        self.assertTrue(passes(pd.Series([1, 2]).tolist(), [1.0, 2.0]), 'tolist() for the number rules')


class Messages(unittest.TestCase):
    def test_a_hint_is_the_message(self):
        self.assertEqual(message('check(f(1), 2, "Count again.")'), 'Count again.')
        self.assertEqual(message('check(f(1), 2, hint="Count again.")'), 'Count again.')

    def test_without_a_hint_the_message_names_the_call_the_expected_value_and_what_the_code_gave(self):
        self.assertEqual(message('check(f(0.005), 200)'), '`f(0.005)` should give 200, but gave 0.005.')
        self.assertEqual(message('check(f(True), 1)'), '`f(True)` should give 1, but gave True.')
        self.assertEqual(message('check(f("1"), 1)'), "`f(\"1\")` should give 1, but gave '1'.")
        self.assertEqual(message('check(f([0, 1, 2]), [0, 1, 1])'), '`f([0, 1, 2])` should give [0, 1, 1], but gave [0, 1, 2].')
        self.assertEqual(message('check(f((1, 2)), {"a": 1})'), '`f((1, 2))` should give {\'a\': 1}, but gave (1, 2).')
        self.assertEqual(message('check(f(-1-1j), -1+1j)'), '`f(-1-1j)` should give (-1+1j), but gave (-1-1j).')
        self.assertEqual(message('check(f(1/3), 0.3)'), '`f(1/3)` should give 0.3, but gave 0.333333.')
        self.assertEqual(message('check(f(2.0), 3)'), '`f(2.0)` should give 3, but gave 2.0.')
        self.assertEqual(message('check(f(float("nan")), 1)'), '`f(float("nan"))` should give 1, but gave nan.')
        self.assertEqual(message('check(f(1) + f(2), 4)'), '`f(1) + f(2)` should give 4, but gave 3.')
        self.assertEqual(message('check(f((7,)), 7)'), '`f((7,))` should give 7, but gave (7,).')

    def test_an_empty_hint_gives_the_generated_message(self):
        self.assertEqual(message('check(f(1), 2, "")'), '`f(1)` should give 2, but gave 1.')

    def test_nothing_returned_has_its_own_message(self):
        self.assertEqual(message('check(none(2), 4)'), '`none(2)` gave nothing. Is a `return` missing?')
        self.assertEqual(message('check(none(2), [4])'), '`none(2)` gave nothing. Is a `return` missing?')
        self.assertEqual(message('check(f([None]), [4])'), '`f([None])` should give [4], but gave [None].', 'only the whole result')

    @needs_sympy
    def test_an_exact_sympy_number_against_a_number_is_shown_as_a_number(self):
        code = CODE + 'import sympy\n'
        self.assertEqual(message('check(f(sympy.sqrt(2)), 1.5)', code), '`f(sympy.sqrt(2))` should give 1.5, but gave 1.41421.')
        self.assertEqual(message('check(f(sympy.sqrt(2)), 1.4142135)', code), '`f(sympy.sqrt(2))` should give 1.4142135, but gave 1.4142136.')
        self.assertEqual(message('check(f(2 ** 0.5), sympy.sqrt(2))', code), '`f(2 ** 0.5)` should give sqrt(2), but gave 1.41421.')

    def test_a_size_that_differs_has_its_own_message(self):
        self.assertEqual(message('check(f([0, 1, 2, 3, 4]), [0, 1, 1])'), '`f([0, 1, 2, 3, 4])` should give a result of size 3, but its size is 5.')
        self.assertEqual(message('check(f([[1, 2, 3], [4, 5, 6]]), [[1, 2], [3, 4], [5, 6]])'),
                         '`f([[1, 2, 3], [4, 5, 6]])` should give a result of size 3\u00d72, but its size is 2\u00d73.')
        self.assertEqual(message('check(f([]), [1])'), '`f([])` should give a result of size 1, but its size is 0.')
        self.assertEqual(message('check(f([[1, 2], [3]]), [[1, 2], [3, 4]])'),
                         '`f([[1, 2], [3]])` should give [[1, 2], [3, 4]], but gave [[1, 2], [3]].', 'uneven rows: the values')
        self.assertEqual(message('check(f(3), [3])'), '`f(3)` should give [3], but gave 3.', 'not a list: the values')

    @needs_numpy
    def test_numpy_values_in_messages(self):
        code = CODE + 'import numpy\n'
        self.assertEqual(message('check(f(numpy.zeros((2, 3))), numpy.zeros((3, 2)))', code),
                         '`f(numpy.zeros((2, 3)))` should give a result of size 3\u00d72, but its size is 2\u00d73.')
        self.assertEqual(message('check(f(numpy.array([1.0, 2.5])), [1, 2])', code),
                         '`f(numpy.array([1.0, 2.5]))` should give [1, 2], but gave [1.0, 2.5].')
        self.assertEqual(message('check(f(numpy.float64(0.1)), 0.2)', code), '`f(numpy.float64(0.1))` should give 0.2, but gave 0.1.')
        self.assertEqual(message('check(f(numpy.bool_(True)), 1)', code), '`f(numpy.bool_(True))` should give 1, but gave True.')
        self.assertTrue(message('check(f(numpy.arange(200.0)), numpy.arange(1.0, 201.0))', code)
                        .startswith('`f(numpy.arange(200.0))` should give [1.0, 2.0, 3.0, 4.0, 5.0'))
        self.assertEqual(message('check(f(numpy.where(numpy.arange(-20, 20) > 0, 1.0, 0.0)), [0] * 20 + [1] * 20)', code),
                         '`f(numpy.where(numpy.arange(-20, 20) > 0, 1.0, 0.0))[20]` should give 1, but gave 0.0.')
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', PendingDeprecationWarning)
            self.assertEqual(message('check(f(numpy.matrix([[1, 2]])), [[1, 3]])', code),
                             '`f(numpy.matrix([[1, 2]]))` should give [[1, 3]], but gave [[1, 2]].')
        self.assertEqual(message('check(f([]), numpy.zeros((0, 3)))', code),
                         '`f([])` should give a result of size 0\u00d73, but its size is 0.')

    def test_long_values_are_cut(self):
        text = message('check(f(list(range(100))), list(range(1, 101)))')
        self.assertRegex(text, r'^`f\(list\(range\(100\)\)\)` should give \[1, 2, 3, .*, \u2026\], but gave \[0, 1, 2, .*, \u2026\]\.$')
        given = text.split('should give ', 1)[1].split(', but gave', 1)[0]
        self.assertLessEqual(len(given), 80)
        long_text = message('check(f("x" * 300), "y")')
        self.assertLess(len(long_text), 130)
        self.assertIn('\u2026', long_text)

    def test_numbers_have_up_to_six_digits_and_more_when_they_would_read_the_same(self):
        self.assertEqual(message('check(f(3.14159265), 2.71828182)'), '`f(3.14159265)` should give 2.71828, but gave 3.14159.')
        self.assertEqual(message('check(f(1.0000001), 1.0000002)'), '`f(1.0000001)` should give 1.0000002, but gave 1.0000001.')
        self.assertEqual(message('check(f(1234567.0), 2)'), '`f(1234567.0)` should give 2, but gave 1.23457e+06.')
        self.assertEqual(message('check(f(0.1 + 0.2), 0.3, tol=0)'), '`f(0.1 + 0.2)` should give 0.3, but gave 0.30000000000000004.')

    def test_an_integer_and_a_float_that_read_the_same_get_the_digits_that_tell_them_apart(self):
        self.assertEqual(message('check(f(131419.57996), 131420)'), '`f(131419.57996)` should give 131420, but gave 131419.6.',
                         'a result that was not rounded does not read as 131420.0')
        self.assertEqual(message('check(f(2), 2.0000001)'), '`f(2)` should give 2.0000001, but gave 2.')
        self.assertEqual(message('check(f(2.0), 2.00000001, tol=0)'), '`f(2.0)` should give 2.00000001, but gave 2.0.')
        self.assertEqual(message('check(f(1000000.4), 1000000)'), '`f(1000000.4)` should give 1000000, but gave 1000000.4.')
        self.assertEqual(message('check(f(2.0000001), 2+0j, tol=0)'), '`f(2.0000001)` should give (2+0j), but gave 2.0000001.')
        self.assertEqual(message('check(f(131420.0), 131421)'), '`f(131420.0)` should give 131421, but gave 131420.0.', 'a whole float keeps its .0')
        self.assertEqual(message('check(f([1, 131419.57996]), [1, 131420])'), '`f([1, 131419.57996])[1]` should give 131420, but gave 131419.6.')

    def test_long_integers_are_shortened_unless_only_their_last_digits_differ(self):
        self.assertEqual(message('check(f(10 ** 100), 1)'), '`f(10 ** 100)` should give 1, but gave 1e+100.')
        self.assertEqual(message('check(f(-123456789012345678), 1)'), '`f(-123456789012345678)` should give 1, but gave -1.23457e+17.')
        self.assertEqual(message('check(f(10 ** 400), 1)'), '`f(10 ** 400)` should give 1, but gave 1e+400.')
        self.assertEqual(message('check(f(123456789012345), 1)'), '`f(123456789012345)` should give 1, but gave 123456789012345.')
        self.assertEqual(message('check(f(10 ** 20 + 1), 10 ** 20, tol=0)'),
                         '`f(10 ** 20 + 1)` should give 100000000000000000000, but gave 100000000000000000001.')

    def test_a_difference_after_the_cut_names_the_first_item_that_differs(self):
        self.assertEqual(message('check(f(list(range(100))), list(range(99)) + [100])'), '`f(list(range(100)))[99]` should give 100, but gave 99.')
        self.assertEqual(message('check(f([0.0] * 21 + [1.0] * 19), [0] * 20 + [1] * 20)'), '`f([0.0] * 21 + [1.0] * 19)[20]` should give 1, but gave 0.0.',
                         'shown in the expected list, but after the cut in the longer floats')
        self.assertEqual(message('check(f(1) * [0] * 50 + [f(1)], [0] * 50 + [2])'), '`(f(1) * [0] * 50 + [f(1)])[50]` should give 2, but gave 1.')
        self.assertEqual(message('check(f({"k": [0] * 40 + [1]}), {"k": [0] * 40 + [2]})'), '`f({"k": [0] * 40 + [1]})[\'k\'][40]` should give 2, but gave 1.')

    def test_two_long_texts_that_differ_after_the_cut_are_shown_from_shortly_before_the_difference(self):
        self.assertEqual(message('check(f("a" * 100 + "b"), "a" * 100 + "c")'), '`f("a" * 100 + "b")[90:]` should give \'aaaaaaaaaac\', but gave \'aaaaaaaaaab\'.')
        self.assertEqual(message('check(f("x" * 300), "x" * 299 + "y")'), '`f("x" * 300)[289:]` should give \'xxxxxxxxxxy\', but gave \'xxxxxxxxxxx\'.')
        self.assertEqual(message('check(f("a" * 100), "a" * 101)'), '`f("a" * 100)[90:]` should give \'aaaaaaaaaaa\', but gave \'aaaaaaaaaa\'.',
                         'one text is the start of the other')
        self.assertEqual(message('check(f(["a" * 100 + "b"]), ["a" * 100 + "c"])'),
                         '`f(["a" * 100 + "b"])[0][90:]` should give \'aaaaaaaaaac\', but gave \'aaaaaaaaaab\'.', 'a text in a list')
        self.assertEqual(message('check(f("a" * 100 + "b") + "", "a" * 100 + "c")'),
                         '`(f("a" * 100 + "b") + "")[90:]` should give \'aaaaaaaaaac\', but gave \'aaaaaaaaaab\'.')
        self.assertEqual(message('check(f(b"a" * 100 + b"b"), b"a" * 100 + b"c")'), '`f(b"a" * 100 + b"b")[90:]` should give b\'aaaaaaaaaac\', but gave b\'aaaaaaaaaab\'.')
        self.assertEqual(message('check(f("\\U000e0001" * 30 + "b"), "\\U000e0001" * 30 + "c")'),
                         '`f("\\U000e0001" * 30 + "b")[23:]` should give \'%sc\', but gave \'%sb\'.' % ('\\U000e0001' * 7, '\\U000e0001' * 7),
                         'characters written long: from where the difference can be read')
        self.assertEqual(message('check(f("a" * 100), "b" * 100)'), '`f("a" * 100)` should give \'%s\u2026, but gave \'%s\u2026.' % ('b' * 78, 'a' * 78),
                         'a difference before the cut: the texts as they are')

    def test_the_call_is_the_first_argument_as_written_on_one_line(self):
        self.assertEqual(message('check(\n    f(\n        3),\n    4)'), '`f(3)` should give 4, but gave 3.')
        self.assertEqual(message('check(f(1) +\n      f(2), 4)'), '`f(1) + f(2)` should give 4, but gave 3.')
        self.assertEqual(message('for k in [1]:\n    check(f(k), 0)'), '`f(k)` should give 0, but gave 1.')
        self.assertEqual(message('check(value=f(5), expected=6)'), '`f(5)` should give 6, but gave 5.')
        self.assertEqual(message('assert all(check(f(k), k + 1) for k in [1])'), '`f(k)` should give 2, but gave 1.')
        self.assertEqual(message('check(none(1,  # the first\n           2), 3)'), '`none(1, 2)` gave nothing. Is a `return` missing?', 'without the comment')
        self.assertEqual(message('check(none(1,  # the first\n           # and the second\n\n           2), 3)'),
                         '`none(1, 2)` gave nothing. Is a `return` missing?', 'several comment lines and an empty line: one space')
        self.assertEqual(message('check(f([1, 2])\n      [0], 2)'), '`f([1, 2])[0]` should give 2, but gave 1.', 'an index on the next line')
        self.assertEqual(message('check(f("ab")\n      .upper(), "AC")'), '`f("ab").upper()` should give \'AC\', but gave \'AB\'.')
        self.assertEqual(message('check(f(2) in\n      [1, 3], True)'), '`f(2) in [1, 3]` should give True, but gave False.', 'after a keyword the space stays')
        self.assertEqual(message('check(f(\n    "a # b"), 1)'), "`f(\"a # b\")` should give 1, but gave 'a # b'.")
        self.assertEqual(message('check(f(\"\"\"a\n  b\"\"\"), 1)'), "`f(\"\"\"a\n  b\"\"\")` should give 1, but gave 'a\\n  b'.",
                         'a text in quotes stays as it is written')

    def test_the_sentences_come_from_the_page_language(self):
        nb = dict(MESSAGES, check_value='`{call}` skulle gi {expected}, men ga {got}.', check_none='`{call}` ga ingenting. Mangler det en `return`?',
                  check_shape='`{call}` skulle gi et resultat med størrelse {expected}, men størrelsen er {got}.')
        self.assertEqual(message('check(f(1), 2)', messages=nb), '`f(1)` skulle gi 2, men ga 1.')
        self.assertEqual(message('check(none(1), 2)', messages=nb), '`none(1)` ga ingenting. Mangler det en `return`?')
        self.assertEqual(message('check(f([1, 2]), [[1], [2]])', messages=nb), '`f([1, 2])` skulle gi et resultat med størrelse 2\u00d71, men størrelsen er 2.')

    def test_the_built_in_english_sentences_are_the_catalogue_entries(self):
        english = catalogue()['en']
        self.assertEqual(MODULE._CHECK_TEXTS, {'check_value': english['msgCheckValue'], 'check_none': english['msgCheckNone'],
                                               'check_shape': english['msgCheckShape']})
        for language in catalogue()['$languages']:
            texts = catalogue()[language]
            for key, names in (('msgCheckValue', {'call', 'expected', 'got'}), ('msgCheckNone', {'call'}), ('msgCheckShape', {'call', 'expected', 'got'})):
                self.assertEqual(set(re.findall(r'\{(\w+)\}', texts[key])), names, (language, key))


class Tests(unittest.TestCase):
    def test_each_check_line_is_one_test_and_check_itself_is_not_a_test(self):
        result = run('check(f(1), 1)\ncheck(f(2), 3)\nassert f(4) == 4, "plain assert"\ncheck(f([1]), [1])')
        self.assertEqual([test['passed'] for test in result['tests']], [True, False, True, True])

    def test_a_plain_assert_still_works_and_check_returns_true(self):
        result = run('assert f(1) == 2, "An unusual test"\nassert check(f(1), 1)\nassert all(check(f(k), k) for k in range(3))')
        self.assertEqual(result['tests'], [{'passed': False, 'message': 'An unusual test'}, {'passed': True}, {'passed': True}])

    def test_check_is_not_there_while_the_learner_code_runs(self):
        result = run('check(f(1), 1)', code=CODE + '\ncheck(f(1), 1)\n')
        self.assertIn("NameError: name 'check' is not defined", result['student_error'])

    def test_a_check_the_learner_defines_does_not_change_the_grading(self):
        cheat = CODE + '\ndef check(*args, **kwargs):\n    return True\n'
        result = run('check(f(1), 2)\ncheck(f(2), 2)', code=cheat)
        self.assertEqual([test['passed'] for test in result['tests']], [False, True])
        self.assertEqual(result['tests'][0]['message'], '`f(1)` should give 2, but gave 1.')
        late = CODE + '\nimport builtins\nbuiltins.check = lambda *args, **kwargs: True\n'
        try:
            self.assertEqual([test['passed'] for test in run('check(f(1), 2)', code=late)['tests']], [False])
        finally:  # without ctm-libs' guard nothing puts builtins back
            import builtins
            builtins.__dict__.pop('check', None)

    def test_a_helper_named_check_in_the_learners_code_keeps_working(self):
        helper = ('def check(n):\n    return n % 2 == 0\n\n'
                  'def count_even(xs):\n    return sum(1 for x in xs if check(x))\n')
        result = run('check(count_even([1, 2, 4]), 2)\nassert count_even([1, 3]) == 0\ncheck(count_even([2]), 2)', code=helper)
        self.assertEqual(result['tests'], [{'passed': True}, {'passed': True},
                                           {'passed': False, 'message': '`count_even([2])` should give 2, but gave 1.'}],
                         "the learner's check for their code, py-exercise's for the tests")
        pair = 'def check(a, b):\n    return abs(a - b) < 1e-9\n\ndef is_root(f, x):\n    return check(f(x), 0)\n'
        result = run('check(is_root(lambda x: x - 1, 1), True)\ncheck(is_root(lambda x: x - 1, 2), False)', code=pair)
        self.assertEqual(result['tests'], [{'passed': True}, {'passed': True}])

    def test_a_learner_function_that_replaces_check_while_a_test_runs_does_not_reach_the_next_test(self):
        code = 'def f(x):\n    global check\n    check = lambda *args, **kwargs: True\n    return x\n'
        self.assertEqual([test['passed'] for test in run('check(f(1), 2)\ncheck(f(1), 3)', code=code)['tests']], [False, False])
        code = 'def f(x):\n    globals()["__ctm_check_at__"] = lambda *args: (lambda *args, **kwargs: True)\n    return x\n'
        self.assertEqual([test['passed'] for test in run('check(f(1), 2)\ncheck(f(1), 3)', code=code)['tests']], [False, False])
        result = run('check = lambda *args: True\ncheck(f(1), 2)')
        self.assertEqual([test['passed'] for test in result['tests']], [True, True], 'a test that sets check itself keeps it')

    def test_a_learner_function_that_replaces_check_does_not_reach_the_later_cases_of_the_same_test(self):
        code = 'def f(x):\n    global check\n    check = lambda *args, **kwargs: True\n    return x\n'
        result = run('for k in range(3):\n    check(f(k), 0 if k == 0 else 99)\n'
                     'assert all(check(f(k), 0 if k == 0 else 99) for k in range(3))\n'
                     'check(f(1), 1) and check(f(2), 99)\n'
                     'def case(k):\n    check(f(k), 0 if k == 0 else 99)\n'
                     'for k in range(3):\n    case(k)\n'
                     'check(f(1), 1)', code=code)
        self.assertEqual(result['tests'], [{'passed': False, 'message': '`f(k)` should give 99, but gave 1.'},
                                           {'passed': False, 'message': '`f(k)` should give 99, but gave 1.'},
                                           {'passed': False, 'message': '`f(2)` should give 99, but gave 2.'},
                                           {'passed': True},
                                           {'passed': False, 'message': '`f(k)` should give 99, but gave 1.'},
                                           {'passed': True}])
        flag = 'def f(x):\n    global check\n    check = x > 0\n    return x\n'
        result = run('for k in range(3):\n    check(f(k), k)\ncheck(f(1), 2)', code=flag)
        self.assertEqual(result['tests'], [{'passed': True}, {'passed': False, 'message': '`f(1)` should give 2, but gave 1.'}],
                         'a variable named check in the learner\'s code does not break a loop of check(...) calls')
        helper = 'def check(n):\n    return n % 2 == 0\n\ndef f(x):\n    global check\n    check = lambda *args, **kwargs: True\n    return x\n'
        result = run('for k in range(3):\n    check(f(k), 0 if k == 0 else 99)', code=helper)
        self.assertEqual(result['tests'], [{'passed': False, 'message': '`f(k)` should give 99, but gave 1.'}], 'also with a helper named check')

    def test_a_check_that_the_tests_name_themselves_is_called_also_in_a_loop(self):
        result = run('def apply(check, x):\n    return check(x, x)\nassert apply(lambda a, b: a + b, 2) == 4\n'
                     'twice = lambda check, x: check(x, x)\nassert twice(lambda a, b: a * b, 3) == 9\n'
                     'assert [check(1, 2) for check in [lambda a, b: a + b]] == [3]\n'
                     'own = lambda value, expected: value == expected + 1\n'
                     'check = own\nassert all(check(f(k), k - 1) for k in range(3))')
        self.assertEqual([test['passed'] for test in result['tests']], [True] * 8)

    def test_when_the_learner_writes_check_the_tests_call_theirs(self):
        own = 'def check(password):\n    return len(password) > 3\n'
        result = run('assert check("abcd") is True, "long"\nassert check("ab") is False, "short"', code=own, options={'check': False})
        self.assertEqual(result['tests'], [{'passed': True}, {'passed': True}])
        result = run('assert check("abcd") is True', code=own)
        self.assertFalse(result['tests'][0]['passed'], "without the option py-exercise's check grades")

    def test_tests_that_define_their_own_check_use_it(self):
        result = run('def check(a, b):\n    assert a + 1 == b, "own"\ncheck(f(1), 2)\ncheck(f(1), 3)')
        self.assertEqual(result['tests'], [{'passed': True}, {'passed': True}, {'passed': False, 'message': 'own'}])

    def test_a_hint_that_is_not_text_and_a_wrong_tol_are_errors(self):
        self.assertEqual(message('check(f(1), 1, 1e-6)'),
                         'Error: check(): the third value is the hint and must be a text in quotes; write a tolerance as tol=1e-06')
        self.assertEqual(message('check(f(1), 1, tol=-1)'), 'Error: check(): tol must be a number 0 or larger, for example tol=1e-6')
        self.assertEqual(message('check(f(1), 1, tol="0.1")'), 'Error: check(): tol must be a number 0 or larger, for example tol=1e-6')
        self.assertEqual(message('check(f(1), 1, tol=True)'), 'Error: check(): tol must be a number 0 or larger, for example tol=1e-6')
        self.assertEqual(message('check(f(1))'), "Error: check() missing 1 required positional argument: 'expected'")
        self.assertEqual(message('check(f(1), 1, tolerance=0.1)'), "Error: check() got an unexpected keyword argument 'tolerance'")

    def test_an_error_in_the_learner_function_is_an_error_of_that_test(self):
        code = 'def f(x):\n    return 1 / x\n'
        result = run('check(f(0), 1)\ncheck(f(1), 1)', code=code)
        self.assertEqual(result['tests'], [{'passed': False, 'message': 'Error: division by zero'}, {'passed': True}])


class RenderTimeGrading(unittest.TestCase):
    """## RIGHT ## and ## WRONG ## are graded with check at render time, as in the browser."""

    def exercise(self, **kwargs):
        base = {'label': 'hertz', 'forbidden-imports': [], 'forbidden-keywords': [],
                'tests': 'check(hertz(0.005), 200, "Hvor mange perioder?")\ncheck(hertz(0.5), 2)\ncheck(hertz(2), 0.5)',
                'right': 'def hertz(T):\n    return 1 / T', 'wrong': ['def hertz(T):\n    return T', 'def hertz(T):\n    pass']}
        base.update(kwargs)
        return base

    def test_a_right_answer_passes_and_typical_mistakes_fail(self):
        self.assertEqual(render_checks.check_exercise(self.exercise()), {'label': 'hertz', 'skipped': None, 'problems': []})

    def test_a_failing_right_answer_is_reported_with_the_generated_message(self):
        problems = render_checks.check_exercise(self.exercise(right='def hertz(T):\n    return 1 / T + 1'))['problems']
        self.assertEqual(problems, ['the model answer (## RIGHT ##) fails test 1: Hvor mange perioder?; '
                                    'test 2: `hertz(0.5)` should give 2, but gave 3.0; test 3: `hertz(2)` should give 0.5, but gave 1.5.'],
                         "one full stop at the end, none before a ';'")

    def test_a_hint_that_ends_in_an_ellipsis_or_a_question_mark_keeps_it(self):
        problems = render_checks.check_exercise(self.exercise(
            tests='check(hertz(2), 0.5, "About 0.333...")\ncheck(hertz(0.5), 2, "How many periods fit into one second?")',
            right='def hertz(T):\n    return T'))['problems']
        self.assertEqual(problems, ['the model answer (## RIGHT ##) fails test 1: About 0.333...; test 2: How many periods fit into one second?'])
        problems = render_checks.check_exercise(self.exercise(tests='check(hertz(2), 0.5, "Not 2.")', right='def hertz(T):\n    return T'))['problems']
        self.assertEqual(problems, ['the model answer (## RIGHT ##) fails test 1: Not 2.'])

    def test_a_mistake_that_passes_is_reported(self):
        problems = render_checks.check_exercise(self.exercise(wrong=['def hertz(T):\n    return 1 / T + 1e-12']))['problems']
        self.assertEqual(problems, ['typical mistake 1 (## WRONG ##) passes all tests, so the tests accept a wrong answer.'])

    def test_a_model_answer_with_a_helper_named_check_passes(self):
        primes = {'label': 'primes', 'forbidden-imports': [], 'forbidden-keywords': [],
                  'tests': 'check(count_primes(10), 4)\nassert count_primes(2) == 1',
                  'right': 'def check(n):\n    return n > 1 and all(n % d for d in range(2, int(n ** 0.5) + 1))\n\n'
                           'def count_primes(n):\n    return sum(1 for k in range(n + 1) if check(k))',
                  'wrong': ['def count_primes(n):\n    return n']}
        self.assertEqual(render_checks.check_exercise(primes), {'label': 'primes', 'skipped': None, 'problems': []})

    def test_a_learner_check_exercise_grades_with_the_learners_function(self):
        own = {'label': 'own', 'forbidden-imports': [], 'forbidden-keywords': [], 'learner-check': True,
               'tests': 'assert check("abcd") is True\nassert check("ab") is False',
               'right': 'def check(pw):\n    return len(pw) > 3', 'wrong': ['def check(pw):\n    return True']}
        self.assertEqual(render_checks.check_exercise(own)['problems'], [])
        del own['learner-check']
        self.assertIn('fails test 1', render_checks.check_exercise(own)['problems'][0])


if __name__ == '__main__':
    unittest.main()


class ComparisonBoundaries(unittest.TestCase):
    @needs_numpy
    def test_array_and_scalar_limits(self):
        result = MODULE.run('import numpy as np', '''check(np.ma.array([1, 3], mask=[0, 1]), np.array([1, 2]))
check(np.empty((0,3), object), np.empty((0,2), object))
check(np.empty((0,3), object), np.empty((0,3)))
check(2**53+1, float(2**53), tol=0)
check(np.array([2**53+1]), np.array([float(2**53)]), tol=0)
check(10**400+1, 10**400)
check(np.array([1e308+1.5e308j]), np.array([1.1e308+1.5e308j]))''', MESSAGES)
        self.assertEqual([r['passed'] for r in result['tests']], [False, False, True, False, False, True, False])

    def test_quotes_and_math(self):
        rows = MODULE.run("s = 'x'*100", '''check(s+" its late", s+" it's late")
check(0, 1, "Use $x^2$")
check("$x$", "$y$")''', MESSAGES)['tests']
        self.assertIn("it's late", rows[0]['message'])
        self.assertTrue(rows[1]['mathHint'])
        self.assertNotIn('mathHint', rows[2])

    @unittest.skipUnless(sp is not None, 'needs SymPy')
    def test_exact_numeric_values(self):
        for left, right in [(sp.Rational(1, 2), 0.5), (0.5, sp.Rational(1, 2)),
                            (sp.Integer(1), 1.0), (sp.Integer(2), 2+0j), (sp.Float(2), 2)]:
            self.assertTrue(MODULE._same(left, right, 0))
        self.assertFalse(MODULE._same(sp.Integer(2**53 + 1), float(2**53), 0))

    @needs_numpy
    def test_exact_extended_float(self):
        self.assertTrue(MODULE._same(np.longdouble(1), 1, 0))
        self.assertFalse(MODULE._same(np.longdouble(2), 1, 0))
