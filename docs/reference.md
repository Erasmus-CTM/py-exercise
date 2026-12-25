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
check(add(1, 2), 3)
check(add(0, 0), 0)
check(add(-1, 1), 0, "A negative number and a positive number can add up to 0.")
```
````

Everything **above** `## TESTS ##` is shown to the student.
Everything **below** is hidden and checked automatically after running the code:
each `check(result, expected value, hint)` line is one test ([Writing tests](#writing-tests)).

Give every option in a `#|` line at the top of the block. Anything else on the opening line
(an `#id`, other classes, `key=value`) is ignored: it sets no option and gives the exercise no
anchor on the web page. For a link to an exercise, put `::: {#my-exercise}` above the block and
`:::` below it. The older opening ```` ```{py-exercise} ```` still works on Quarto 1.8, but only
without anything else on the line; see [installation](installation.md) for newer Quarto.

Each option is one line. An option that goes on over several `#|` lines gives a warning. A line
that looks like `## TESTS ##` but is spelled differently (`## TESTS`, `## TEST ##`) stops the
render, because the tests below it would be shown to the student.

---

## Cell Options (`#|`)

| Option | Type | Default | Description |
|--------|-----|----------|--------------|
| `label` | String | `py-exercise-N` | Unique ID of the exercise |
| `caption` | String | — | Name stored with the exercise in the JSON download; it is not displayed on the page |
| `forbidden-imports` | comma-separated | — | Forbidden `import` statements (top-level module name) |
| `forbidden-keywords` | comma-separated | — | Forbidden function or method names such as `sum` or `sort` (`sort` forbids both `sort(x)` and `x.sort()`; write names without a leading dot), and the statements `for`, `while`, `with`, `lambda`, `class`, `global`, `nonlocal`, `try`, `raise`, `del`, `assert`, `yield` (`for` and `with` also forbid `async for` and `async with`, `try` also `try ... except*`, `yield` also `yield from`) |
| `show-test-hints` | `true` / `false` | `true` | Show the message of a failed test (its hint, or the sentence that says what was expected) |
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
| `show-test-hints` | `true` | Show the message of a failed test (its hint, or the sentence that says what was expected) |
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

Buttons, test results, the submission and download sections, the rule-check
messages (forbidden imports, etc.) and the sentence of a failed `check(...)`
without a hint are all translated – the messages are passed into the Python
environment for that purpose.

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

## PDF, Word and other files

Misspelt settings and block options give the same warnings in printed files as on the web page. `ctm-assessment: strict: true` stops the build on a warning.

A format without the page's scripts (PDF, Word, EPUB, Markdown, a notebook)
prints the starter code only, or an empty block to write in when there is none.
The block's options, the tests and the checked model answers are left out. The `task`
option is for the AI and is not printed either, so write the assignment above
the block, as for the web page.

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
(`sum(x)`, `x.sort()`) and the listed statements, each with its other spellings:
`for` also forbids `async for`, `with` also `async with`, `try` also
`try ... except*`, and `yield` also `yield from`. Other words, such as `if` or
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

The result is saved only while saving is on. If a student checks the starter code
as written, the browser saves the result without copying the starter code.
Reset clears that result. An older answer saved without per-test results counts
as not attempted until the student checks it again.

### Download code and results as JSON

The **Download as JSON** button saves the current editor
content and test results of every exercise to a local file — for personal
documentation. No server is involved. Like the encoded submission, it includes the saved last
check of an exercise after a reload, as long as the code has not been edited since that check;
otherwise `result` is `null`. The format of the file is unchanged.

The download is always available, regardless of whether submission mode is
enabled.


## Writing tests

Each top-level statement below `## TESTS ##` is run and reported as one test,
in the same namespace as the student's code, after the student's code has run.
Write a test case with `check`:

```python
check(value, expected, hint=None, *, tol=1e-8)
```

````markdown
## TESTS ##
check(hertz(0.005), 200, "How many periods fit into one second?")
check(hertz(0.5), 2)
check(step([0, 1, 2]), [0, 1, 1], "Use >= in the comparison.")
check(poles(1, 2), [-1+1j, -1-1j])
check(grid(2), [[0, 0], [0, 1]], tol=1e-6)
assert replace("a") == "b", "An unusual test: a plain assert still works"
````

`check` comes with py-exercise: the tests use it without an import, and it is
never counted as a test itself. It is given to the tests after the student's
code has run, and `check` does not exist while the student's code runs. A
function named `check` that the student writes does not change the grading:
the student's own code keeps calling it (a helper named `check` works as the
student meant), and each `check(...)` call of the tests is graded by
py-exercise's `check`. This also holds when a function of the student's gives
the name `check` another value while a test runs: the later cases of that test
(in a loop, in `all(...)`, after `and`) are graded by py-exercise's `check`
too, and the next test starts with it again. Tests that use the name `check`
for something of their own (`check = ...`, `def check`, a parameter named
`check`) call their own. Define a helper directly. Changing `globals()["check"]` inside a test does not replace the grader for that test. A `check` in a loop
belongs to the one test that the loop is: `for n in range(5): check(double(n), 2 * n)`
is one test, which fails at the first wrong case. `check` returns `True` when the
case passes, so it also works inside `assert` or `all(...)`.

### What counts as the same

The expected value decides:

| Expected value | The test passes when |
|---|---|
| `True` or `False` | the result is `True` or `False` (also NumPy's) and the same; `1` is not `True` |
| a real number (`int`, `float`, also NumPy's) | the result is a real number, not `True` or `False`, within the tolerance; `nan` matches `nan`, `inf` and `-inf` only themselves |
| a complex number | the result is a number, not `True` or `False`, within the tolerance |
| a list, tuple or NumPy array | the result is a list, tuple or NumPy array (not a text) of the same shape, and each item passes by these rules; a list and a tuple with the same items are the same, and a NumPy matrix counts as its array |
| a dictionary | the result is a dictionary with the same keys, and each value passes by these rules |
| a text (`str`) | the result is the same text |
| `None` | the result is `None` |
| anything else | `result == expected`; a pandas Series or DataFrame passes when `expected.equals(result)`: the same index, values and dtype, with no tolerance |

The tolerance `tol` is `1e-8` unless you give one. It is relative to the size
of the expected value when that is larger than 1 and absolute otherwise:
`check(area(2), 12.566, tol=1e-3)` accepts a result within 0.1 % of 12.566,
and `check(error(), 0, tol=1e-3)` a result within 0.001 of 0. `tol=0` asks for
the exact value. If a result can be a complex number, write the expected values
as complex numbers too (`2+0j`): a real expected value needs a real result.
To compare the numbers of a pandas result by these rules, check
`result.tolist()` or `result.to_numpy()` against a list.

An exact SymPy number, such as `sqrt(2)`, `pi` or `1 + I`, counts as the
number it stands for when the expected value is a number: `sqrt(2)` passes
`check(root(), 1.41421356237)`, and a failed test shows it as a number. An
integral, derivative, limit, sum or product that is not worked out (`Integral(...)`,
`Subs(Derivative(...), ...)`) does not count as a number. To ask for the
exact value, write the expected value with SymPy: `check(root(), sympy.sqrt(2))`
compares with `==`, so a result of `1.41421356237` does not pass.
SymPy integers and rational numbers follow the numeric tolerance rule.
For an exact fraction use `assert answer() == sympy.Rational(1, 3)`.

### What the student sees

A failed test with a hint shows the hint. Without a hint, the student sees a
sentence in the page's language (the texts are in CTM Assessment's message
catalogue, ctm-libs' `locales/py-exercise.js`):

- "`hertz(0.5)` should give 2, but gave 0.5." The call is the first value of
  `check` as you wrote it (on one line, without comments). Numbers are shown
  with up to six significant digits and whole numbers in full (up to 15
  digits), texts in quotes, and a long list is cut with "…". When two numbers
  would read the same, they get the digits that tell them apart:
  "`interest(100000, 0.05, 5.6)` should give 131420, but gave 131419.6."
  When the item where two lists differ is cut off, or reads the same, the
  sentence names the first item that differs:
  "`signal(100)[57]` should give 0.25, but gave 0."
  Two long texts that differ only after the cut are shown from shortly before
  their first difference:
  "`letter("Mia")[92:]` should give 'week later.', but gave 'week later'."
- "`hertz(0.5)` gave nothing. Is a `return` missing?" when the result is `None`
  and something else is expected.
- "`grid(2)` should give a result of size 2×2, but its size is 2×3." when the
  result and the expected value are both lists or arrays and their sizes differ.

A hint that only repeats the call and the expected value is not needed: the
sentence says the same. With `show-test-hints: false`, students see neither the
hint nor the sentence, only whether each test failed. After running, each test
shows:

- ✓ **Test n** – test succeeded
- ✗ **Test n** – with its message (if `show-test-hints: true`)

Output printed by the student's code is shown above the results; output printed
while the tests run is not shown, so capture it in the test if it should be
checked.

### Mistakes in `check(...)` stop the render

When the page is built, a `check(...)` that cannot run stops the render with a
message that names the exercise and the call: fewer than two values, a keyword
other than `hint=` and `tol=`, more than three values, or a number as the third
value (the place of the hint; write a tolerance as `tol=0.001`). This needs no
Python on the machine that renders. A call whose values are given with `*` or
`**`, or with a `lambda` among them, is not read here; the page reports it if it
cannot run. Nor are tests that use the name `check` for something of their own,
such as a parameter (`def helper(check): ...`), a loop variable
(`for check in ...`), `with ... as check` or an import (`import os, check`): a
`check(...)` call there may be theirs.

### Unusual tests: a plain `assert`

An `assert` statement is a test as well. Use it for what `check` cannot
express, for example what the code prints:

```python
with __import__("contextlib").redirect_stdout(__import__("io").StringIO()) as output:
    returned = greet("Mia")
    assert returned == "Hello, Mia!", "Return the greeting"
    assert output.getvalue() == "Hello, Mia!\n", "Print exactly one greeting line"
```

The message is the text after the comma in `assert ..., "message"`. A test
without a message shows "Assertion failed"; a test that raises another error
shows that error. Put helper imports or set-up inside the test (or inside one
`with`/`try` block, as above) so that they are not counted as passed tests.

When the students are asked to write a function named `check` themselves (the
starter code defines `check` at the top level), the tests call the student's
function, as before, and py-exercise's `check` is not available in that
exercise.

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
check(add(1, 2), 3)
check(add(0, 0), 0)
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
`forbidden-imports` and `forbidden-keywords`, then the tests, with the same `check`), in Python on
the machine that renders. The render stops with a message naming the exercise and the failing
tests (a `check` without a hint is named with its English sentence) if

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
check(fib(0), 0)
check(fib(1), 1)
check(fib(6), 8, "fib(6) = fib(5) + fib(4) = 5 + 3")
check(fib(10), 55)
```
````

---

## Dependencies

| Dependency | Purpose |
|---|---|
| Pyodide 0.28.3 (CDN) | The package loads an unused worker when the page opens. Each **Check** consumes a clean Python interpreter and discards it afterwards, including on error or Stop. Downloads can be cached; Python variables, files and library settings are not reused. Imports in both the submitted code and the tests are loaded before running them. |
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

### What is shared between exercises?

Every **Check** starts with its own Python interpreter, even on a page that
also has notebook-style editors. The learner's code and the teacher's tests
run together; the next **Check** gets a new interpreter. Variables, files
created by Python, and library settings from earlier work are not carried
over. Packages installed by a notebook are not inherited either; import the
packages your exercise needs in its own code or tests. The browser can cache
the downloaded Python and package files, so it
does not need to fetch all of them again. Starting the interpreter and loading
packages can still take time.

A page can have several graded exercises. Their checks run one at a time.
The first uses the unused worker that starts when the page opens. Editing
again can start another unused worker in the background. A long check
offers **Stop** after 20 seconds by default. It ends only that worker and does
not restart an interactive notebook, cancel another exercise, or repeat the
stopped program. Editing the code during a Check ends that attempt. Loading Python and packages is not counted in the 20 seconds;
Python startup times out after 180 seconds; a package load still running
after 180 seconds offers Stop. Change the time with `py-exercise: {stop-after: 30}` or `ctm-assessment: {stop-after: 30}`.

As before, `if __name__ == "__main__":` blocks do not run during a check, and
`sys.exit()` in learner code or tests is reported. Saving the student's editor
and last result is separate from saving Python's working state.

The tests run in the student's browser. Use these results for practice, not
for marks that count or as evidence of the student's achievement.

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
