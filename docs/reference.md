# Detailed functionality reference

[Start here](../README.md) · [Authoring guide](authoring.md)

## Usage

py-exercise is a part of CTM Assessment ([installation](installation.md));
list the package's filter. No additional filter is needed – Pyodide and
Monaco Editor are automatically loaded from a CDN:

```yaml
filters:
  - ctm-assessment
```

---

## Basic Syntax

````markdown
```{.py-exercise}
#| label: task-1
#| caption: Implement addition
def add(a, b):
    pass

## TESTS ##
assert add(1, 2) == 3,   "add(1, 2) should return 3"
assert add(0, 0) == 0,   "add(0, 0) should return 0"
assert add(-1, 1) == 0,  "add(-1, 1) should return 0"
```
````

Everything **above** `## TESTS ##` is shown to the student.
Everything **below** is hidden and checked automatically after running the code.

Give every option in a `#|` line at the top of the block. Anything else on the opening line
(an `#id`, other classes, `key=value`) is ignored: it sets no option and gives the exercise no
anchor. The older opening ```` ```{py-exercise} ```` still works on Quarto 1.8; see
[installation](installation.md) for newer Quarto.

---

## Cell Options (`#|`)

| Option | Type | Default | Description |
|--------|-----|----------|--------------|
| `label` | String | `py-exercise-N` | Unique ID of the exercise |
| `caption` | String | — | Name stored with the exercise in the JSON download; it is not displayed on the page |
| `forbidden-imports` | comma-separated | — | Forbidden `import` statements (top-level module name) |
| `forbidden-keywords` | comma-separated | — | Forbidden function or method names such as `sum` or `sort` (`sort` forbids both `sort(x)` and `x.sort()`; write names without a leading dot), and the statements `for`, `while`, `with`, `lambda`, `class`, `global`, `nonlocal`, `try`, `raise`, `del`, `assert`, `yield` |
| `show-test-hints` | `true` / `false` | `true` | Show the assertion message on failure |
| `task` | text | — | the assignment that AI feedback is told to help with; needed when `feedback: true` (see [AI feedback](#shared-feedback-integration)) |
| `learner-level` | text | — | who the students are, for AI feedback, e.g. `first-year course` |
| `feedback-language` | language tag | the page language | language of the AI feedback |
| `save` | `true` / `false` | follows `py-exercise: save`, then the shared `ctm-assessment: save` | `false` does not keep this exercise's code in the browser; `true` keeps it |
| `feedback-policy` | policy name | — | the AI feedback policy of this exercise |
| `context`, `feedback-context` | comma-separated element IDs, `none` or `auto` | — | the learning context of AI feedback (see [Shared dependency and learning context](#shared-dependency-and-learning-context)); when both are set, `feedback-context` wins |

A `#|` line whose name is not in this table is not an option of py-exercise. It is ignored, and the build says so with a warning that names the exercise and the
option the name looks like (`#| forbiden-imports: os` is `forbidden-imports`). A site built with `ctm-assessment: strict: true` stops on the warning.

---

## Global Options (YAML Frontmatter)

Apply to all exercises in the document, can be overridden at the cell level:

```yaml
py-exercise:
  forbidden-imports: [os, sys, subprocess]
  forbidden-keywords: [for, while, sorted]
  show-test-hints: true
  submission: true
  submission-key: "my-secret-key"
  lang: en
```

| Option | Default | Description |
|--------|----------|--------------|
| `forbidden-imports` | `[]` | Forbidden imports for all exercises (a list, or comma-separated) |
| `forbidden-keywords` | `[]` | Forbidden keywords for all exercises (a list, or comma-separated) |
| `show-test-hints` | `true` | Show the assertion message on failed tests |
| `submission` | `false` | Enable submission mode |
| `submission-key` | `"py-exercise"` | XOR key used to encode results |
| `lang` | `ctm-assessment: lang`, then `lang`, then `"en"` | UI language (`"en"`, `"de"` or `"nb"`) |
| `feedback` | `false` | AI feedback for the exercises ([below](#shared-feedback-integration)) |
| `stop-after` | `ctm-assessment: stop-after`, then `20` | Seconds before a running check offers **Stop** |

The options combine key by key across `_quarto.yml`, profiles,
`_quarto.yml.local`, `_metadata.yml` files and the page's front matter: a page
that sets one option keeps the project's other options.
`ctm-assessment: {lang: nb, stop-after: 30}` sets the language and Stop time
of every CTM Assessment component at once; `py-exercise:` overrides them for
this component. `show-test-hints`, `submission` and `feedback` take `true` or
`false`; another value warns and uses the default.

---

## UI Language

Currently supported: **English (`en`)**, **German (`de`)** and **Norwegian
Bokmål (`nb`)**. **The default is English** – without any setting, the UI
appears in English.

The extension reads the language in this order:

1. `py-exercise: lang:` – explicit override
2. `ctm-assessment: lang:` – the language of every CTM Assessment component
3. **Quarto's own `lang:`** – the normal case
4. `en` – fallback

Quarto's standard key is therefore enough; no extra option is needed:

```yaml
---
title: "Python Exercises"
lang: de
filters:
  - ctm-assessment
---
```

Regional variants are shortened (`de-DE` → `de`); Norwegian `no` and Nynorsk
`nn` get the Bokmål interface (before py-exercise 0.4.0, English). An
unsupported language (e.g. `fr`) silently falls back to English and does
**not** break rendering.

Buttons, test results, the submission and download sections, and the rule-check
messages (forbidden imports, etc.) are all translated – the latter are passed
into the Python environment for that purpose.

### Multilingual Projects

Since the language comes from Quarto's `lang:`, the extension works with
multilingual setups without any extra effort. When building via Quarto
profiles, one `lang:` per profile is enough:

```yaml
# _quarto-de.yml
project:
  output-dir: docs/de
lang: de
```

```yaml
# _quarto-en.yml
project:
  output-dir: docs/en
lang: en
```

Each language is a separate render pass; the text is then fixed in the
respective HTML output. A language switcher that links to the other version
therefore automatically switches the extension's language as well.

### Adding Another Language

The interface texts are in CTM Assessment's message catalogue, in ctm-libs
(`locales/py-exercise.js`, shared with the other components' catalogues). A
new language is added there with all its texts; see ctm-libs'
[development guide](https://github.com/Erasmus-CTM/ctm-libs/blob/main/docs/development.md#messages).

---

## Rule Checking

If a student uses a forbidden construct, the code is **not executed** and an
error message is shown instead.

```yaml
# Per exercise:
#| forbidden-imports: os, sys
#| forbidden-keywords: for, while, lambda
```

Typical use cases:
- Forbidding `for`/`while` → the solution must use a list comprehension, `map`
  or recursion (comprehensions are not `for` statements and remain allowed)
- Forbidding `sorted` → a custom sorting algorithm is required
- Forbidding `math` → students practise a formula instead of using a library

The check reads the student's code before it runs. It recognises direct calls
(`sum(x)`, `x.sort()`) and the listed statements; other words, such as `if` or
`return`, are ignored. It is a teaching restriction, not a security boundary:
indirect forms such as `f = sum`, `__import__("math")` or `exec(...)` are not
detected. If an exercise requires a particular method (for example recursion),
add a test that checks it.

---

## Submission Mode

Submission export and JSON download serve different purposes. An encoded
submission is a course hand-in format; JSON is an ordinary downloadable record
of the code and results. Neither is a secure examination mechanism.

### Collect an encoded submission

The submission header and the **Export results** button are
enabled by setting `submission: true` in the document front matter. Students
enter their Student ID and Quiz ID, then click the button to get an encoded
string to submit.

The encoded string can be decoded by the instructor with the following
function (the repository's `decode.py` asks for the key and string and prints
the decoded JSON):

```python
import json, base64

def decode_submission(encoded: str, key: str = "py-exercise") -> dict:
    key_bytes = key.encode("utf-8")
    xored     = base64.b64decode(encoded)
    raw       = bytes(b ^ key_bytes[i % len(key_bytes)] for i, b in enumerate(xored))
    return json.loads(raw.decode("utf-8"))

data = decode_submission("...", key="demo-key-2026")
print(data["sid"], data["results"])
```

Each exercise is reported with its last check. A check counts when it was made on this page,
and also after the student reloads or reopens the page: the last check is saved in the browser
with the answer, and an exercise that shows "Last checked ...: correct" is exported with that
result. The saved check counts only while the code is the code that was checked. As soon as the
student edits the code, the old result stops counting and the exercise is reported as not
attempted (0 of 0) until it is checked again. The format of the string is unchanged.

Three limits: the result is saved only while saving is on (the page's `save` setting, and the student's own "Do not save on this device" choice), code that
is still the starter is never saved, and answers saved by an older version of the page have no
per-test results, so those exercises count as not attempted until the student checks them once
more.

### Download code and results as JSON

The **Download as JSON** button saves the current editor
content and test results of every exercise to a local file — for personal
documentation. No server is involved. Like the encoded submission, it includes the saved last
check of an exercise after a reload, as long as the code has not been edited since that check;
otherwise `result` is `null`. The format of the file is unchanged.

The download is always available, regardless of whether submission mode is
enabled.


## Test Output

Each top-level statement below `## TESTS ##` is run and reported as one test,
in the same namespace as the student's code. Put helper imports or set-up
inside the assertion (or inside one `with`/`try` block) so that they are not
counted as passed tests. After running, each test shows:

- ✓ **Test n** – test succeeded
- ✗ **Test n** – with the assertion message (if `show-test-hints: true`)

The assertion message is the text after the comma in `assert ..., "message"`.
A test without a message shows "Assertion failed"; a test that raises another
error shows that error. If `show-test-hints: false` is set, students only see
whether a test failed, without a hint as to why. Output printed by the
student's code is shown above the results; output printed while the tests run
is not shown, so capture it in the test if it should be checked.

## Checked model answers (optional)

An exercise can carry its own model answer and typical mistakes, and the build then checks that
the tests tell them apart. After `## TESTS ##`, add `## RIGHT ##` (one correct answer) and
`## WRONG ##` (one typical mistake; repeat the line for each further mistake):

````markdown
```{.py-exercise}
#| label: add
def add(a, b):
    pass
## TESTS ##
assert add(1, 2) == 3
assert add(0, 0) == 0
## RIGHT ##
def add(a, b):
    return a + b
## WRONG ##
def add(a, b):
    return a - b
## WRONG ##
def add(a, b):
    return 3
```
````

When the page is rendered, each answer is run with the same checks the browser runs (the rules
`forbidden-imports` and `forbidden-keywords`, then the tests), in Python on the machine that
renders. The render stops with a message naming the exercise if

- the model answer is blocked by a rule, stops with an error, or fails a test, or
- a typical mistake passes all tests.

A typical mistake that a rule blocks is fine: the rule did its job. The sections are never written
to the page; learners see only the starter code and the tests. They go after `## TESTS ##`: a
marker before it, or in a block without it, stops the render, because the code would otherwise be
shown to learners. After `## TESTS ##`, a line that is meant as a marker but is not exactly
`## RIGHT ##` or `## WRONG ##` also stops the render and names the line: for example `## WRONG 1 ##`,
`## RIGHT`, `# RIGHT`, `# RIGHT:`, `#RIGHT#`, `## RIGHT ##:` or `## SOLUTION ##` (a line that starts with `#`
and whose first word is RIGHT or WRONG, with a single `#` only when the line holds nothing else or the word is in capitals; or with `##` and a first word of ANSWER, SOLUTION, MODEL
or MISTAKE; a no-break space counts as a space). An ordinary comment such as `# wrong type raises TypeError` is fine. In a block that
uses the sections, every `## ... ##` line is held to this rule; in a block without them, a line
such as `## note ##` is an ordinary test line, as before. The same checks run when the page is
rendered to other formats.

Each answer runs as ordinary Python on the machine that renders, in the project folder and with
the rights of the person rendering, in its own Python process (a process that an answer starts is stopped with it); nothing is sandboxed. An answer
that runs longer than 60 seconds is stopped and counts as an error. Python for the check is
`QUARTO_PYTHON` if set, otherwise `python3`, `python` or `py`; a Python that is not installed is
skipped for the next one, but one that starts and crashes stops the render. An exercise whose
answers or tests import a package that this Python does not have (for example numpy or
matplotlib) is not run; the render prints a note naming the package and goes on. Install the
package to have that exercise checked too. Exercises without these sections need no Python and
are not changed.

`code-tools: true` and `code-tools: source: true` put the whole `.qmd` file on the page,
including these sections. Do not use them on a page with model answers that learners should not
see.

---

## Full Example

````markdown
---
title: "Python Exercises – SoSe 2025"
filters:
  - ctm-assessment
py-exercise:
  submission: true
  submission-key: "sose25-final"
  lang: en
---

Implement a recursive function `fib(n)` that returns the n-th
Fibonacci number (fib(0) = 0, fib(1) = 1).

```{.py-exercise}
#| label: fibonacci
#| caption: Fibonacci sequence
#| forbidden-keywords: for, while
def fib(n):
    pass

## TESTS ##
assert fib(0) == 0,  "fib(0) should return 0"
assert fib(1) == 1,  "fib(1) should return 1"
assert fib(6) == 8,  "fib(6) should return 8"
assert fib(10) == 55, "fib(10) should return 55"
```
````

---

## Dependencies

| Dependency | Purpose |
|---|---|
| Pyodide 0.28.3 (CDN) | Loaded automatically through CTM Assessment's shared runtime (ctm-libs); one runtime per page, shared with math-exercise and pyodide-interaktiv. The Pyodide packages that the starter code and the tests of the page's exercises import (numpy, scipy, ...) load in the page's start stage, before the first **Check**, once for the whole page (ctm-libs lists them when the page is rendered); a package the list missed loads at **Check**. A load that does not finish within 180 s shows a message, and the next **Check** tries again. |
| Monaco Editor 0.46 (CDN) | Loaded automatically; if it takes longer than 60 s a message appears, replaced by the editors if they still arrive. |

### Tests

The tests need ctm-libs, the library of CTM Assessment, installed for a
[development build](installation.md#development-of-py-exercise).
`npm ci && npm test` runs the browser-runtime tests (jsdom) and, when Quarto is
installed, the render tests; `python -m unittest discover -s tests`
challenges the published examples and checks the isolation of learner code.
Both read ctm-libs' files from `CTM_LIBS_EXTENSION` (without it, from
`_extensions/ctm-libs` or `_extensions/<owner>/ctm-libs`).
In VS Code, **Terminal → Run Task…** offers the same commands
(`.vscode/tasks.json`): the default test task runs the tests, the default build
task renders the example and then tests.

### What learner code can change

Each **Check** runs the learner's program in a fresh namespace, so nothing
from an earlier check leaks in through names, and the checker's own code lives
in a private module (`_ctm_py_exercise`), not in the namespace the interactive
cells share. The program runs in the page's one Python interpreter, the one
that also grades math-exercise and the drag-and-drop checks, and a check puts
back what ordinary work changes in it, so that normal work in one exercise has
no effect on another (ctm-libs' `_ctm_guard`, about 2 to 6 ms per run, about 30 ms once per page):

- `builtins` (including a patched `input`), `sys.stdout`/`stdin`/`stderr`, the
  display and exception hooks, the recursion limit, `sys.path`, `sys.argv`,
  `sys.tracebacklimit`, `sys.set_int_max_str_digits`, `os.environ`;
- the working directory and the files in it: files and folders the program
  created are removed, files it changed or deleted (including a file the page
  provided) are written back (up to 2000 entries and 32 MiB in the folder, 8 MiB
  per file; above that the files are not kept, and the guard records it);
- the learner's own modules in `sys.modules` (a `helper.py` it wrote and
  imported, or a module it made by hand); imported standard packages stay cached;
- the attributes of CTM's own modules (the checkers, this module), of `math`
  and `cmath`, the warning filters, the gc settings, the
  trace and profile functions, the handlers of SIGINT and the other common signals,
  and what the program registered with `atexit.register`;
- if already imported (the guard imports nothing): numpy's error state, print
  options, pandas' options, matplotlib's
  open figures and `rcParams`, sympy's printing settings, the `decimal` context and
  the root logger.

`random` and numpy's legacy generator start each run from a fresh seed from the
system and get the page's own state back afterwards: a `random.seed(1)` in one run
reaches neither the next run nor the page, and consecutive runs print different
"random" numbers.

The attributes of the other standard modules (`json`, `string`, `time`, ...) are
not restored.

`sys.exit()` in learner code or tests is reported, not raised.

This protects against accidents, **not against a
determined learner**. Learner code and the checkers share one interpreter, so
code that sets out to patch a checker, the tests, or the guard itself can make
the checks of the page report "Correct". The tests also run beside the
learner's code, so the learner can always fool their own tests. A result of
py-exercise (also the one in an export) is therefore a self-check by the
learner, never evidence of what the learner can do. A full reload of the page
starts a fresh interpreter; the saved answers and results stay in the browser's
storage and are shown again.

Grading happens in the learner's browser: the tests are part of the page and a
determined learner can read them or fake a result. Use it for practice, not
for assessment or exams; for exams use pyodide-interaktiv as the IDE. A program that never ends (an endless loop) cannot
be interrupted when Python runs on the page itself; the page has to be
reloaded. When pyodide-interaktiv is on the page, Python runs in a worker: a
check that runs longer than 20 s offers **Stop**, which restarts Python for the
whole page. Loading Python and packages is not counted; a load that has not
finished after 180 s offers Stop, or ends with a message while Python is still
starting. Change the time with `py-exercise: {stop-after: 30}` (seconds), or
for all CTM components of a project with `ctm-assessment: {stop-after: 30}`.
A check interrupted by an interactive cell's Stop or restart is repeated once
on the new runtime. As before, `if __name__ == "__main__":` blocks do not run
during a check.

The page's Python runtime (Stop, the load limit, the shared interpreter
guard) is ctm-libs' `runtime/pyodide-runtime.js`, loaded once per page for
all components; change it there.

---

## Shared feedback integration

AI feedback is part of CTM Assessment; enable it for the exercises with:

```yaml
py-exercise:
  feedback: true
```

Supply `#| task: ...` in each Python cell with the learner's assignment. Optional
`#| feedback-language: en` and `#| learner-level: ...` configure the feedback.
Each editor then gets **Feedback** and the shared settings cogwheel. Feedback
uses current code without executing it. Checker summaries and learner output
are included only after checking that exact code; edits and Reset invalidate
them. Hidden test source, assertion messages, tracebacks and submission details
are excluded. Without `feedback: true`, existing checker behavior is unchanged.
A site built without AI feedback (`ai-feedback: enabled: false`, for example
in a profile, or `CTM_FEEDBACK=off quarto render`) has no Feedback button and
nothing that only feedback reads (task, learner level); a page that sets
`feedback: true` is named in one build message, and `#| task:` is still
required, so both builds fail alike.

Cross-integration examples and acceptance tests live in
[Erasmus-CTM/ctm-assessment](https://github.com/Erasmus-CTM/ctm-assessment).

## Configurable shared teaching policies

AI feedback loads named definitions from `ai-feedback: policy-files:` (the
files of the project, profiles, `_metadata.yml` and the page add up) and
selects one with `ai-feedback: policy:` (the nearest setting wins); policies
use `base-prompt`, `step-prompt` and named `extends` inheritance. Loading
policy files only registers definitions. The earlier keys `project-policy`,
`page-policy` and `page-policy-files` keep working in CTM Assessment 0.9 with a
build warning. See the [shared policy guide](https://github.com/Erasmus-CTM/ctm-libs/blob/main/docs/feedback-policies.md).

## Shared dependency and learning context

py-exercise loads AI feedback from ctm-libs, CTM Assessment's library, when
`py-exercise: feedback: true` is set; nothing is copied into this extension.
Omitted `context` collects preceding section prose; `context: none` opts out;
`context: id1,id2` selects tagged `.ai-context` blocks reusable by text, math
and Pyodide activities, followed by the prose of the exercise's own section
without those blocks. `feedback-context` is an alias. See the
[shared guide](https://github.com/Erasmus-CTM/ctm-libs/blob/main/docs/reference.md)
for policies, limits, evidence boundaries and settings.

### Standalone example

`example.qmd` demonstrates this package with shared feedback. In a [development setup](installation.md#development-of-py-exercise) run `CTM_COMPONENT_DEV=1 quarto render example.qmd`; no other integration extension is required. The example builds automatically on pushes and pull requests; download the `standalone-example` Actions artifact. Feedback defaults to copy mode, which needs no API key.

### Page and exercise feedback policies

Put teaching policy definitions in YAML files and activate them explicitly with
`policy` or a cell's `#| feedback-policy: name`. A policy file registers
definitions; `policy-files` alone does not change page behavior. The same
named policy can be reused across integrations.

YAML `ai-feedback.exercises.<integration>.<label>` targets one authored label;
an explicit named selection takes precedence over that entry. Omitted settings
inherit; `steps` replaces the entire list. See the
[shared policy guide](https://github.com/Erasmus-CTM/ctm-libs/blob/main/docs/feedback-policies.md).
