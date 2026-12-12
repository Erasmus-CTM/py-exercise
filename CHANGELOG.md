# Changes

## Unreleased

- **`NOTICE`** (no behaviour change): states that py-exercise stores no vendored or derived third-party file, and names the projects it works next to and where their notices are (ctm-libs: coi-serviceworker MIT; ctm-checkers: the ports of STACK's proof library).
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
