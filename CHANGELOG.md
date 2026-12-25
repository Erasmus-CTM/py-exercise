# Changes

## Unreleased

- The Check button regains keyboard focus after a check unless the student has moved on.

- Printed Python exercises warn about misspelled options and settings, and `strict: true` makes those warnings stop the build. Dates on restored results follow the page language.

- **PDF, Word, EPUB and other files no longer show the tests.** They printed the whole block: the options, the starter code, and the tests with the expected results and hints. Now they print the starter code only, or an empty block to write in. The tests are still read, so a mistake in `check(...)` stops these files as before.

- A block whose first line is `## TESTS ##`, or whose marker is written with no-break spaces, no longer shows its tests as starter code. A block whose last line is `## TESTS ##` no longer shows that line in the starter code.

- **Mistakes that showed the tests to students now stop the render**: a misspelt `## TESTS ##` line (`## TESTS`, `## TEST ##`, `### TESTS ###`), and an opening line such as `{py-exercise #first}`, which Quarto does not read as an exercise. The message says what to write.

- An option that goes on over several `#|` lines gives a warning. The extra lines were shown as starter code, and the option had no value.

- Tests with zero tolerance also compare extended precision NumPy numbers by their exact value.

- Tests now catch missing array entries, different sizes of empty arrays and differences between large numbers. Messages distinguish long texts and different kinds of truth values. Teachers can include formulas in hints with dollar signs. A misspelt page option now gives a warning or stops a strict build.

- **The guides and examples write tests with `check(...)`** (documentation and examples only). The reference has a new section, "Writing tests": the form of a test case, what counts as the same, what the student sees, the `check(...)` mistakes that stop the render, and when a plain `assert` is the better test (printed output, for example). The basic and full examples of the reference, the authoring guide and the example pages (`example.qmd`, `example-mini.qmd`, `example-en.qmd`, `examples/_feedback-policies.qmd`) use `check(...)`; the tests of printed output and of recursion in `example-en.qmd` stay `assert`. The table rows for `show-test-hints` say that it hides the hint and the generated sentence alike. `tests/test_greeting_example.py` now grades the greeting example through the page's Python (`run`), which gives the tests `check`. Tests: `tests/test_example_checks.py` (the example pages' right and wrong programs; every documented starter compiles and fails its tests), `tests/test_greeting_example.py`.

- **A test can be written as `check(result, expected value, hint)`, one line per test case.** `check(hertz(0.5), 2)` passes when `hertz(0.5)` gives 2, within a tolerance of `1e-8` relative to the expected value (absolute below 1); `tol=1e-6` sets another. The expected value decides what counts as the same: a number needs a number (`True` is not 1, and a real expected value needs a real result; an exact SymPy number such as `sqrt(2)`, `pi` or `1 + I` counts by its value, an integral or derivative that is not worked out does not), a list, tuple or NumPy array needs a list, tuple or array of the same shape whose items pass by the same rules, a dictionary the same keys, a text the same text and `None` needs `None`; `nan` matches `nan`, and an infinity only itself. A NumPy matrix counts as its array, and a pandas Series or DataFrame passes when its `equals` says so (the same index, values and dtype; compare `.tolist()` for the number rules). A failed test with a hint shows the hint. Without one it says what was expected, in the page's language: "`hertz(0.5)` should give 2, but gave 0.5.", "`hertz(0.5)` gave nothing. Is a `return` missing?" or "`grid(2)` should give a result of size 2×2, but its size is 2×3." (ctm-libs' `msgCheckValue`, `msgCheckNone` and `msgCheckShape`; the English sentences are also built into the Python for the render-time checks). Numbers are shown with six significant digits and whole numbers in full (up to 15 digits). Two numbers that would read the same get the digits that tell them apart ("`interest(100000, 0.05, 5.6)` should give 131420, but gave 131419.6.", also for an integer against a float), and when the item where two lists differ is cut off or reads the same, the sentence names that item ("`step(range(-20, 20))[20]` should give 1, but gave 0.0."). Two long texts that differ only after the cut are shown from shortly before their first difference ("`letter("Mia")[92:]` should give 'week later.', but gave 'week later'."), also when they are items of a list. The call is written on one line without its comments; a text in quotes stays as written. `check` is given to the tests after the student's code has run, so a function named `check` that the student writes does not change the grading: the student's code keeps calling theirs (a helper named `check`, for example to test one number, works as the student meant), and the tests' `check(...)` calls are graded by py-exercise's `check`, also when a function of the student's gives the name `check` another value while a test runs, for the later cases of that test too (in a loop, in `all(...)`, after `and`); tests that use the name `check` for something of their own (`check = ...`, a parameter named `check`) call their own. When the starter code defines `check` (the students are asked to write it), the tests call the student's function, as before. The render-time check of `## RIGHT ##` and `## WRONG ##` answers runs the same Python, so it grades `check` tests in the same way; the failed tests it names no longer end in ".;", and a hint that ends in an ellipsis ("About 0.333...") or a question mark keeps that ending. Plain `assert` tests work as before. Tests: `tests/test_check.py` (every comparison rule, also for SymPy numbers, with 300 random NumPy cases that compare the fast path for arrays with the item-by-item rule; the sentences in English and Norwegian, also for an integer against a float and for a difference after the cut, in a list or in a long text; a student who defines `check`, also as a built-in, as a helper of their own code or while a test runs, also in a loop, in `all(...)` and after `and`; a starter that defines `check`; a model answer and a mistake graded with `check`, also a model answer with a helper named `check`), `tests/runtime.test.cjs` (the page passes the sentences in its language) and `tests/browser/check.mjs` (Chromium with real Pyodide, run by the "Packages per page (browser)" workflow).

- **A `check(...)` test that cannot run stops the render.** When the page is built, in every output format, each test is read for `check(...)` calls with fewer than two values, a keyword other than `hint=` and `tol=`, more than three values, or a number as the third value, which is the place of the hint (`check(area(2), 12.566, 1e-3)` meant as a tolerance). The render stops once with a list of every such call on the page, with its exercise and what is wrong, and an example of a correct call. A call with `*` or `**` values or a `lambda` among its values is not read; nor are the tests of an exercise whose starter defines `check`, or whose tests use the name `check` for something of their own (a function, a parameter, a loop variable, `with ... as check`, an import such as `import os, check`, one of several names given values at once such as `check, other = ...`, or a name in a `case` pattern). The list shows each call on one line, without its comments. The reading is done in Lua (`check-calls.lua`), so it needs no Python on the machine that renders. Tests: `tests/check-calls.test.cjs`.

- **py-exercise asks for ctm-libs interface level 5** (nothing changes with a current CTM Assessment). Level 5 brings the sentences that a failed `check(...)` test case shows when it has no hint (`msgCheckValue`, `msgCheckNone` and `msgCheckShape` in the message catalogue), so `py-exercise.lua` now passes `{api = 5}` to the bootstrap. With an older ctm-libs the render stops with "py-exercise needs a newer ctm-libs than ... Update CTM Assessment: ...". The fixed ctm-libs input of the asset-guard job (`ASSETS_LIB_REF` in `assets-guards.yml`) moves from e55afa2 (interface level 4) to 5972995 (ctm-libs `main` on 20 December 2026, interface level 5), because the older input would stop every render in that job. Test: `tests/render.test.cjs`.

- **The source panel under an example shows attribute values with backslashes correctly.** The panel rebuilds the opening line of a block (`{.py-exercise ...}`, `{.jsxgraph ...}`) from its attributes and escaped only quotes. A value with a backslash before a punctuation mark (TeX's `\{` or `\\`) was shown so that it read back differently, and a value ending in a backslash (a Windows folder such as `C:\Kurs\`) broke the shown line. `_filters/example-source.lua` now escapes backslashes before quotes, as pyodide-interaktiv does. A shown value can have more backslashes than the author typed (`\\alpha` for `\alpha`); Quarto reads both the same. Tests: `tests/dot-form-render.test.cjs`.

- **The asset-guard job tests against ctm-libs e55afa2** (CI only). Its fixed ctm-libs input (`ASSETS_LIB_REF` in `assets-guards.yml`) moves from 3916076 (ctm-libs 0.9.0, interface level 3) to e55afa2 (ctm-libs `main` on 20 December 2026, 0.10.0, interface level 4), because py-exercise now asks for interface level 4 and the older input stopped every render in that job (5972995 since the level 5 entry above).

- **py-exercise asks for ctm-libs interface level 4** (nothing changes with a current CTM Assessment). Every exercise adds its code to the page's list of Python packages (`ctm.python`, level 4) and uses the saved-answer interface (`ctm.ui.exercise`, level 3), so `py-exercise.lua` now passes `{api = 4}` to the bootstrap (`{api = 5}` since the level 5 entry above). With an older ctm-libs the render stops with "py-exercise needs a newer ctm-libs than ... Update CTM Assessment: ..." instead of building the page without the package list. Test: `tests/render.test.cjs`.

- **A forbidden statement is also forbidden in its other spellings.** With `forbidden-keywords`, `for` now also blocks `async for`, `with` also `async with`, `try` also `try ... except*`, and `yield` also `yield from`; before, a student could get round the rule with these forms. Comprehensions are still allowed when `for` is forbidden. Tests: `tests/test_normal_work.py`.

- **CI uses the one shared copy of the script that reads a review commit's dependency commits** (no behaviour change). `example.yml`, `publish-examples.yml` and `preload-browser.yml` take `tools/ci/review-dependencies.py` from the `main` of the ctm-assessment repository (a sparse checkout, as ctm-libs and math-exercise do) and log its commit with the other dependency commits. The copy in `.github/` is removed. `tests/ci-follow-main.test.cjs` fails if a copy comes back or a workflow runs one.

- If a Python package fails to load, the exercise reports a loading problem. Check the same code again when the connection returns.
- Editors have distinct accessible names. Download controls and hints are easier to read.

- A waiting check can be stopped independently. Keyboard focus returns to Run checks after stopping.

- Feedback can use a named note in the same hint or solution as the activity. Exercises outside that box skip the note.

- Clearing saved answers stops the Python checks for those answers, so a program stuck in a loop cannot keep the next exercise waiting.

- Only the first Python exercise preloads its packages on page load. Later exercises fetch their own imports as needed. A first check of a later exercise can take longer.

- **Every Python Check starts with a fresh interpreter.** The first unused worker starts when the page opens; editing again can start another. Each Check owns its worker, including its variables, files, and imported libraries; it is discarded after completion, error or Stop. Notebook cells keep their existing shared interpreter and are not affected by checks. The teacher’s test imports are loaded as well as the student’s imports. New regression tests alternate normal CSV and Decimal exercises with page-worker work, and record Check times.

- **Each check is announced once.** The short result ("All 3 tests passed!", "2 of 3 tests passed", "Error in code") goes to a polite live region (`role="status"`, hidden from sight), emptied when a check starts or the code is reset. An exercise without tests says "0 of 0 tests passed", as the screen does. The detailed result is not a live region, so the program's output and the test list are not read out as they stream in. Tests: `tests/runtime.test.cjs` (in jsdom) and `tests/browser/status.mjs` (Chromium with real Pyodide, run by the "Packages per page (browser)" workflow). Not tried with a screen reader.
- **Ctrl+Enter (Cmd+Enter on a Mac) also runs the checks** in the code editor, as Shift+Enter does. Both Ctrl and Cmd are bound on every platform. One press runs one check. The editor's text box carries `aria-keyshortcuts="Shift+Enter Control+Enter Meta+Enter"`.
- **The README links to the new documentation site** (documentation only, no change to the code). The README and docs/README point to the new documentation (draft).
- **The render-time answer check reads an answer's output more carefully.** The verdict counts only when a newline follows the last result marker, and only that line is read, so text an answer (or a process it started) writes to the real output before or after the verdict no longer breaks it. A flood of output no longer fills memory: the end of the error output (64 KB) is kept, and an answer that writes more than 8 MB to its output is stopped and reported as "it produced too much output". Tests: `tests/test_render_checks.py`.
- **Marker edge cases of the render-time answer checks.** With a single `#`, a first word in capitals (`# RIGHT:`, `# WRONG 1`, `# RIGHTS`) now stops the render like `## RIGHT`; a lower-case comment such as `# wrong type raises TypeError` or `# right angle` is still a comment. A no-break space (U+00A0) in a marker line counts as a space, so `## RIGHT ##` typed with no-break spaces is a marker and not test code. The check reads an answer's result as soon as it is written and then stops the answer's process group, so an answer that leaves a background process no longer waits out the time limit. Tests: `tests/render-checks.test.cjs`, `tests/test_render_checks.py`.
- **An exercise can carry a model answer and typical mistakes that are checked when the page is built (opt-in).** After `## TESTS ##`, `## RIGHT ##` holds a correct answer and each `## WRONG ##` a typical mistake. At render time each one is run in its own Python process (60 seconds at most) with the same `violations` and `run` code the browser uses (`render_checks.py` reads it from `py-exercise.js`). The render stops, as for any other error of the extension, if the model answer is blocked by a rule, stops with an error or fails a test, or if a mistake passes all tests. The sections are never written to the page, and the exercise's revision ignores them. Markers must be exact: after `## TESTS ##` a line that is meant as a marker but is not one (`## WRONG 1 ##`, `## RIGHT`, `# RIGHT`, `#RIGHT#`, `## RIGHT ## text`, `## SOLUTION ##`, ...) stops the render and is named, and in a block that uses the sections every `## ... ##` line is held to this rule. A marker before `## TESTS ##` or in a block without it stops the render too (this also holds for other output formats, which print the block without the sections). Each answer runs in its own Python process, and a process an answer starts is stopped with it. Exercises that import a package the build's Python does not have (numpy, matplotlib, ...) are skipped with a note. Exercises without the sections get the same page and revision as before, and a test line such as `## note ##` or `# wrong type raises TypeError` stays an ordinary line there. Tests: `tests/render-checks.test.cjs`, `tests/test_render_checks.py`.
- **Export results and Download as JSON use the saved last check after a reload.** Before, they counted only checks made since the page was opened: after a reload the exercise showed "Last checked ...: correct", but the export said 0 of 0 and the download had `result: null`.
  The per-test results of the last check are now saved with the answer (`inputs.checked` in the saved record), and a reloaded page counts them while the code is unchanged since that check. If the student edits the code, the old result no longer counts, as before.
  The submission string and the JSON keep their format (`label`, `passed`, `total`, `tests`); only the values after a reload change. Answers saved by an older version have no per-test results and count as not attempted until the exercise is checked again; code that is still the starter is not saved. Tests: `tests/runtime.test.cjs` (real ctm-libs store, two page loads).
- **A `#|` option that py-exercise does not know is reported.** `#| forbiden-imports: os` was ignored without a word: the exercise was built with nothing forbidden.
  The build now warns, naming the exercise and the option the name looks like (`did you mean forbidden-imports?`), and `ctm-assessment: strict: true` stops on the warning like on any other.
  The names that count are the `where: cell` entries of `options.yml`, read by `option-names.lua`. `context` and `feedback-context`, which ctm-libs reads from every cell, were missing from
  `options.yml` and from the options table of the reference; they are listed now (`feedback-policy` is in the table too). Tests: `tests/option-names.test.cjs`, `tests/test_options.py`.
- **The install command in messages and docs uses the `.zip`; the loose-value warning no longer promises an error** (no behaviour change). `quarto add .../ctm-assessment.tar.gz` fails on Windows, so the errors of the extension (`py-exercise.lua`) and the installation guide print `quarto add https://erasmus-ctm.github.io/ctm-assessment/ctm-assessment.zip`, the same files. The warning for a value that py-exercise accepts loosely ends with "using <default>." instead of announcing an error in CTM Assessment 1.0 (ctm-libs reads the setting). Tests: `tests/asset-guards.test.cjs`, `tests/render.test.cjs`. `ctm-bootstrap.lua` (a copy of ctm-libs' file, byte for byte) keeps the `.tar.gz` hint for now, because pyodide-interaktiv copies it too; the hint moves to the `.zip` together with pyodide-interaktiv later (the `.tar.gz` is still published).
- **`{.py-exercise}`: the exercise block has a form that renders on every Quarto.** Newer Quarto reads the name of the block `{py-exercise}` up to the hyphen as a language
  (`py`) and sends the page to Jupyter; without Jupyter the render fails, and the setting `engine: markdown` works only in the page's own front matter. The dot form `{.py-exercise}`
  is a class, not a language: every Quarto leaves it for the filter, so the page needs no setting. The older form works as before (on Quarto 1.8; on newer Quarto it still needs
  `engine: markdown` on the page). Both give the same cell: nothing else of the block differs, and attributes on the opening line (`#id`, `key=value`) are not options, as before, so
  options stay in the `#|` lines. The filter and the example-source panels (they show the opening the author wrote) take both. The guides and examples use the dot form. Tests:
  `tests/dot-form-render.test.cjs` renders the same exercises in both forms and compares the cells (and, with `CTM_QUARTO_NEWER` set to a newer Quarto, renders the dot form there with no
  `engine:` and a Python without Jupyter); `tests/test_example_checks.py` and `tests/test_greeting_example.py` read both forms. `scripts/check-page-languages.py` (run by CI, and by `tests/test_page_languages.py`) reads every example page with its includes, as Quarto 1.11.9 does, and fails for a page that has a block newer Quarto reads as a language (`{py-exercise}` is read as `py`) and no `engine: markdown`. The source panels of the example pages show the whole opening line the author wrote (`#id`, other classes, `key=value`), and the reference says that anything on the opening line except the class is ignored. The CI download of Quarto 1.11.9 is checked against the release's checksums file.
- **`options.yml` lists every `#|` option and `py-exercise:` setting** in one file next to the extension, with its type, allowed values,
  default, a one-sentence description and an example. It includes the options that the reference table left out (`task`, `learner-level`,
  `feedback-language`, `save`, `feedback-policy`). The documentation tables are generated from it (the new reference is built in
  ctm-assessment). `tests/test_options.py` compares it with the options the Lua file reads, in both directions, and with the allowed values
  and literal defaults of the `ctm.settings` calls. `scripts/options_drift.py` is the shared checker (the same file is in every component
  repository); the workflows install PyYAML for it. No behaviour changes.

- **CI builds against the current `main` of ctm-libs and ctm-checkers** (no behaviour change). The workflows `example.yml`, `publish-examples.yml` and `preload-browser.yml` no longer carry default
  commits of ctm-libs and ctm-checkers: they check out `main`, and a head commit's `CTM-Review-Refs` trailer still names other commits for a coordinated change. Each run logs the commits it
  resolved in its step summary ("Dependency commits"). The ctm-libs input of `assets-guards.yml` (`ASSETS_LIB_REF`) stays a fixed commit (see the asset-guard entry above). `tests/ci-follow-main.test.cjs` keeps this in step.
- **`NOTICE`** (no behaviour change): states that py-exercise stores no vendored or derived third-party file, and names the projects it works next to and where their notices are (ctm-libs: coi-serviceworker MIT; ctm-checkers: the ports of STACK's proof library).
  Review fix: `_extensions/py-exercise/LICENSE` carries the AGPL-3.0-or-later text (NOTICE pointed to the repository's file, which `quarto add` does not copy); `tests/notice.test.cjs` checks it.

- **The packages an exercise imports arrive in the page's start stage, before the first Check.** Each exercise adds its starter
  code and its tests to the page's one list of Python packages (ctm-libs API level 4, `ctm.python`); the shared Python worker loads
  the list, with dependencies, in its background stage, once for the whole page (together with what pyodide-interaktiv and
  math-exercise on the page ask for). On a page that also has pyodide-interaktiv cells, only that extension's own packages are in the
  start stage (its Run never waits for an exercise's packages); the rest of the list follows in the background, and a Check that needs a
  package that is on its way takes part in that download (every byte once). Check still resolves the learner's imports (`loadPackagesFromImports`) as the fallback for
  a package the list missed, and an older ctm-libs without the list works as before. The text of the code is read, not
  its syntax tree: an import in a comment counts. Test: `tests/browser/preload.mjs` (Chromium with real Pyodide).
- The documentation and the code comment no longer promise that a learner's code cannot change what the page
  grades: learner code shares the interpreter with the checkers, so a verdict is the learner's self-check, never
  evidence. For exams use pyodide-interaktiv as the IDE (reference, "What learner code can change").
- Normal work in one exercise has no effect on another: a run of learner code now goes through ctm-libs'
  `_ctm_guard.snapshot(True)`, which also puts back the attributes of the CTM modules, `math`, `cmath`, `random`,
  the warning filters, the working folder's files, the learner's own modules, `sys.argv`, `os.environ`,
  `sys.set_int_max_str_digits`, the gc settings, the trace and profile functions, the signal handlers and what the run
  registered with `atexit.register`, and, if already imported, numpy (`random` and `np.random` start each run from a fresh seed and the page's own stream is put back, so a run's seed does not leak and consecutive runs differ), pandas' options,
  matplotlib, sympy, the decimal context and the root logger. The guard says that it has this form
  (`_ctm_guard.LEARNER_SNAPSHOT`); with an older ctm-libs without the flag `run()` uses `snapshot()`, and an error
  inside the guard is no longer taken for that. It costs about 5.5 ms per run with numpy, sympy, matplotlib and pandas loaded (about 2 ms without), and about 30 ms once per page. The tests
  (`tests/test_normal_work.py`, 19) need ctm-checkers (`CTM_CHECKERS_SRC`), sympy, numpy, matplotlib and pandas; the CI
  workflow provides them. The review builds against the head of ctm-libs#72 (the guard, merged with ctm-libs main and its
  equivalence reasoning input), named in the head commit's `CTM-Review-Refs`.
- CI builds, tests and publishes the examples against ctm-libs 3916076, the Release 1.0
  review head (the commit the CTM Assessment package ships) (H3, L21 of the 26 Oct review): the
  published examples used ctm-libs `main`, the example build an older commit.
- `.github/review-dependencies.py` equals the umbrella's copy (L10): review
  trailers may name ctm-checkers and ctm-stack; the old name ai-feedback is
  refused.
- The reference's link to the shared feedback section works again.
- The CHANGELOG's "Unreleased" entry for the step-3 bootstrap is listed under
  0.5.0, where the code shipped it.
- The Monaco editor follows the site's light/dark mode (and its live toggle).
  The theme was fixed to `vs`, which also switched the pyodide-interaktiv
  editors on the same page to light.

## 0.5.0 (CTM Assessment consolidation, phase B3)

- Standalone editors use the shared WebKit clipboard capability guard before
  construction, retaining normal copy fallbacks on plain HTTP exam hosting.
- Code and checked results use ctm-libs' shared answer store. Saving settings,
  source changes, page/course deletion and unavailable storage follow the shared policy.
- Existing pyex code is migrated lazily from HTML, extensionless and index URLs.
  The current path wins; cached-page writes supersede migrated records.
- Reset cancels the shared pending save and suppresses Monaco's starter change.
  Returning to starter code removes the answer; restored code never runs Python.
- Changed-source answers are offered read-only. Last checked results are muted
  until a new check; results for code edited during a check are discarded.
- Every exercise offers Copy answer, including when saving is off. Shared
  ctm-libs clipboard and selected-text fallbacks work without Python.
- Requires the phase B1 ctm-libs store and UI catalogue.
- `ctm-bootstrap.lua` is ctm-libs' new copy (CTM Assessment consolidation
  step 3): the bootstrap takes options for pyodide-interaktiv 1.9. py-exercise
  passes none, so its messages and behaviour are unchanged.

## 0.4.0 (CTM Assessment 0.9.0)

py-exercise is a part of CTM Assessment and loads its library ctm-libs for
settings, languages, the page's Python runtime and AI feedback.

### Changed for authors

- **Install CTM Assessment**: a page with py-exercise stops rendering with
  the CTM Assessment install command when the package is missing (component
  development builds set `CTM_COMPONENT_DEV=1`).
- **Norwegian Bokmål**: pages in `nb`, `no` or `nn` get the Bokmål interface
  (before: English), and exercise feedback is written in Bokmål unless the
  exercise sets `feedback-language`. `ctm-assessment: lang` sets the language
  of every component.
- **`show-test-hints: false` written as a YAML boolean now hides the hints**,
  as documented. Before, only the quoted string `"false"` did; the boolean was
  ignored and the hints were shown.
- **Settings combine key by key** across `_quarto.yml`, profiles,
  `_quarto.yml.local`, `_metadata.yml` and the page: a page that sets one
  `py-exercise:` option keeps the project's other options.
- Values other than true or false for `submission`, `show-test-hints` and
  `feedback` warn (they become errors in CTM Assessment 1.0) and keep their
  previous result.
- A site built without AI feedback (`ai-feedback: enabled: false` or
  `CTM_FEEDBACK=off`) has no Feedback button and leaves out what only feedback
  reads; a page with `feedback: true` is named in one build message.
- Teaching policies: `policy-files` and `policy` replace `page-policy-files`,
  `page-policy` and `project-policy`, which keep working with a warning.
- Code, tests and settings that contain `</script>` no longer break the page.

### Unchanged

The exercise syntax, the checks and their messages, grading, and the English
and German texts.

### For maintainers

- Scripts and styles are cacheable HTML dependencies (`py-exercise`,
  `py-exercise-feedback`; the runtime and catalogue from ctm-libs), loaded once
  per page; Pyodide 0.28.3.
- `ctm-bootstrap.lua` is a byte-for-byte copy of ctm-libs'
  `bootstrap/ctm-bootstrap.lua`; `feedback-loader.lua` and
  `shared/pyodide-runtime.js` are gone (now in ctm-libs).
