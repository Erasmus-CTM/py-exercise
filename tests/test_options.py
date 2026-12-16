"""options.yml lists every option of py-exercise that the code reads, and nothing else.

The `#|` lines of an exercise are read by `parseBlockOptions` as `opts["name"]`; the `py-exercise:` metadata
section is read with `ctm.settings.*`. Both are compared with `_extensions/py-exercise/options.yml` in both
directions, with the allowed values and literal defaults of the settings calls too.
"""
import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import options_drift as drift  # noqa: E402

EXTENSION = ROOT / '_extensions' / 'py-exercise'
LUA = ['_extensions/py-exercise/py-exercise.lua']

RULES = [
    drift.Rule(LUA, 'cell', r"""\bopts\[["'](?P<key>[a-z][a-z-]*)["']\]"""),
    # ctm-libs reads the policy option of a cell: ctm.feedback.selection(el, opts)
    drift.Rule(LUA, 'cell', r"""\bfeedback\.selection\(el, opts\)""", key='feedback-policy'),
    # ... and the context of a cell: ctm.feedback.context(el, opts) reads `context` and its alias `feedback-context`
    drift.Rule(LUA, 'cell', r"""\bfeedback\.context\(el, opts\)""", key='context'),
    drift.Rule(LUA, 'cell', r"""\bfeedback\.context\(el, opts\)""", key='feedback-context'),
]
# Written by the code itself, never by an author: none at present.
INTERNAL = set()


def code():
    reads = drift.collect(ROOT, RULES)
    calls = drift.settings_calls(ROOT, LUA)
    reads += [drift.Read('settings', call.section, call.key, call.file, call.line) for call in calls]
    return reads, calls


class Options(unittest.TestCase):
    def setUp(self):
        self.data = drift.load(EXTENSION / 'options.yml')
        self.reads, self.calls = code()

    def test_the_file_matches_the_code_in_both_directions(self):
        self.assertEqual(drift.compare(self.data, self.reads, self.calls, internal=INTERNAL), [])

    def test_the_extraction_finds_the_options(self):
        found = {(read.where, read.key) for read in self.reads}
        for expected in (('cell', 'label'), ('cell', 'task'), ('cell', 'learner-level'), ('cell', 'feedback-language'),
                         ('cell', 'feedback-policy'), ('cell', 'context'), ('cell', 'feedback-context'), ('settings', 'submission'), ('settings', 'forbidden-imports')):
            self.assertIn(expected, found)

    def test_an_option_the_code_reads_but_the_file_lacks_is_reported(self):
        data = copy.deepcopy(self.data)
        data['options'] = [o for o in data['options'] if not (o['where'] == 'cell' and o['key'] == 'learner-level')]
        problems = drift.compare(data, self.reads, self.calls, internal=INTERNAL)
        self.assertTrue(any('`learner-level`' in p and 'does not declare' in p for p in problems), problems)

    def test_a_declared_option_that_no_code_reads_is_reported(self):
        data = copy.deepcopy(self.data)
        data['options'].append(dict(key='never-read', where='cell', type='string', description='Nothing reads this.', example='never-read: x'))
        problems = drift.compare(data, self.reads, self.calls, internal=INTERNAL)
        self.assertTrue(any('`never-read`' in p and 'no code reads' in p for p in problems), problems)

    def test_a_changed_default_of_a_setting_is_reported(self):
        data = copy.deepcopy(self.data)
        for option in data['options']:
            if option['where'] == 'settings' and option['key'] == 'show-test-hints':
                option['default'] = False
        problems = drift.compare(data, self.reads, self.calls, internal=INTERNAL)
        self.assertTrue(any('defaults to' in p and '`show-test-hints`' in p for p in problems), problems)


if __name__ == '__main__':
    unittest.main()
