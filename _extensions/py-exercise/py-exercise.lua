-- py-exercise is a part of CTM Assessment. Its library ctm-libs (settings,
-- languages, the Python runtime, AI feedback, the JSXGraph check) is found by
-- the canonical bootstrap, which stops the render with the install command
-- when CTM Assessment is missing, and with the update command when its
-- ctm-libs is older than interface level 5 (ctm.ui.exercise is level 3,
-- ctm.python, the page's list of Python packages, level 4, and the texts of
-- check(...) without a hint, msgCheckValue, msgCheckNone and msgCheckShape, level 5).
local ctm = dofile(quarto.utils.resolve_path("ctm-bootstrap.lua"))("py-exercise", {api = 7})
-- A web page or slides, where the scripts run. Every other format prints the starter code.
local function onPage() return quarto.doc.is_format("html:js") end
-- The check(...) calls of the tests, read at render time (check-calls.lua).
local checkCalls = dofile(quarto.utils.resolve_path("check-calls.lua"))

-- Decided per page in the first pass: ctm-libs' feedback preparation runs for
-- exercise feedback or for `.ai-feedback` activities on the page; not otherwise.
local needFeedback = false
-- Seconds after which a running check offers Stop (stop-after).
local stopAfter = 20
local INSTALL = "quarto add https://erasmus-ctm.github.io/ctm-assessment/ctm-assessment.zip"

local function requireAssets()
  if type(ctm.runtime.page) ~= "function" then
    ctm.fail("P13 requires an updated CTM Assessment page-worker runtime. Reinstall CTM Assessment: " .. INSTALL)
  end
  local assets = ctm.assets
  if type(assets) ~= "table" or type(assets.use) ~= "function" or type(assets.mode) ~= "function" then
    ctm.fail("py-exercise needs the shared assets API. Update CTM Assessment: " .. INSTALL)
  end
  local layout = ctm.layout
  if type(layout) ~= "table" or type(layout.use) ~= "function" then
    ctm.fail("py-exercise needs the shared layout API. Update CTM Assessment: " .. INSTALL)
  end
end
----
-- py-exercise.lua
--
-- Quarto filter extension for interactive Python exercises with hidden unit tests.
-- Works standalone (loads Pyodide + Monaco from CDN automatically) or combined with
-- a Pyodide extension (coatless-quarto/pyodide, Erasmus-CTM/pyodide-feedback) —
-- in that case declare the Pyodide filter first, py-exercise second.
--
-- Syntax:
--
--   ```{.py-exercise}
--   #| label: my-task
--   #| caption: Task 1 – Addition
--   #| forbidden-imports: os, sys
--   #| forbidden-keywords: sorted, for
--   def add(a, b):
--       pass
--   ## TESTS ##
--   check(add(1, 2), 3, "Add both numbers.")
--   check(add(0, 0), 0)
--   assert add(2, 2) == 4, "A plain assert is a test too"
--   ```
--
-- One top-level statement after `## TESTS ##` is one test. check(value, expected, hint=None, *, tol=1e-8) is
-- py-exercise's test case (MODULE_PY in py-exercise.js); without a hint, a failed case says what was expected.
--
-- Optional, after the tests: `## RIGHT ##` (a model answer) and `## WRONG ##` (a typical mistake, once for each).
-- They are run at render time and never reach the page.
--
-- Global options in YAML front matter:
--
--   py-exercise:
--     forbidden-imports: [os, sys]
--     forbidden-keywords: [sorted, for]
--     submission: true
--     submission-key: "my-secret-key"
----

-- Inject CSS / JS only once per document
local hasExerciseSetup = false

-- Unique counter across all exercises in the document
local exerciseCounter = 0

-- Global forbidden lists (read from document Meta, applied to every exercise)
local globalForbiddenImports  = {}
local globalForbiddenKeywords = {}

-- Submission mode
local submissionEnabled = false
local submissionKey     = "py-exercise"

-- Whether failed tests reveal their assertion message (default: true)
local globalShowTestHints = true
-- AI feedback for the exercises: `py-exercise: feedback: true` asks for it
-- (feedbackWanted, where it is set: feedbackOrigin); a build without AI
-- feedback (P22) refuses it (feedbackEnabled).
local feedbackWanted, feedbackOrigin, feedbackEnabled = false, nil, false

-- Interface language, resolved per page by ctm-libs (see Meta below):
--   1. `py-exercise: lang: xx`     – explicit override
--   2. `ctm-assessment: lang: xx`  – every component of the project
--   3. Quarto's own `lang:`        – set per profile in a multilingual project
--   4. "en"                        – fallback
-- Region subtags are dropped ("de-DE" -> "de", "no" and "nn" -> "nb");
-- unsupported languages fall back to English instead of failing the render.
-- Every interface text is in ctm-libs' message catalogue (locales/py-exercise.js).
local lang = "en"

----
-- This extension's version (its _extension.yml), for its HTML dependencies.
----
local function extensionVersion()
  local f = io.open(quarto.utils.resolve_path("_extension.yml"), "r")
  local version = f and f:read("*a"):match("\nversion:%s*['\"]?([%w%.%-]+)")
  if f then f:close() end
  return version or "0"
end

----
-- Helper: JSON for an inline <script>: <, > and & as \u escapes, so that
-- text such as "</script>" in code, tests or settings cannot end the script
-- (as ctm-libs' feedback.lua writes its data).
----
local function scriptJson(value)
  return (quarto.json.encode(value):gsub("<", "\\u003c"):gsub(">", "\\u003e"):gsub("&", "\\u0026"))
end

----
-- Helper: split a comma-separated #| option string into a list of trimmed strings.
----
local function splitCommaList(str)
  local result = {}
  if not str or str == "" then return result end
  for item in str:gmatch("[^,]+") do
    local trimmed = item:match("^%s*(.-)%s*$")
    if trimmed ~= "" then table.insert(result, trimmed) end
  end
  return result
end

----
-- Helper: merge two lists, deduplicating by value.
----
local function mergeLists(base, extra)
  local seen   = {}
  local result = {}
  for _, v in ipairs(base) do
    if not seen[v] then seen[v] = true; table.insert(result, v) end
  end
  for _, v in ipairs(extra) do
    if not seen[v] then seen[v] = true; table.insert(result, v) end
  end
  return result
end

-- Rules are sets for grading. Their order in metadata must not change the
-- revision, and presentation/submission settings are not checker inputs.
local function sortedRules(values)
  local out = {}
  for i, value in ipairs(values) do out[i] = value end
  table.sort(out)
  return out
end

----
-- Helper: parse #| key: value lines. Any other `#|` line (a folded text, a list) is reported and left out of the code.
----
local function parseBlockOptions(text)
  local opts  = {}
  local lines = {}
  local lost  = {}
  for line in text:gmatch("([^\r\n]*)") do
    local k, v = line:match("^#|%s*(.-):%s*(.-)%s*$")
    if k and v then opts[k] = v
    elseif line:match("^#|") then
      if line:match("^#|%s*%S") then table.insert(lost, line) end
    else table.insert(lines, line) end
  end
  for _, line in ipairs(lost) do
    quarto.log.warning("py-exercise: " .. (opts["label"] or "an exercise") .. ": the line `" .. line
      .. "` is not `#| option: value` and is ignored. Write each option on one line.")
  end
  return table.concat(lines, "\n"), opts
end

----
-- Helper: an option that options.yml does not list is a misspelling, and the exercise would be built without it.
-- quarto.log.warning is the path that `ctm-assessment: strict: true` collects.
----
local function warnUnknownOptions(opts, divId)
  local file = io.open(quarto.utils.resolve_path("options.yml"), "r")
  if not file then return end
  local text = file:read("*a")
  file:close()
  for _, option in ipairs(dofile(quarto.utils.resolve_path("option-names.lua")).unknown(opts, text)) do
    quarto.log.warning("py-exercise: " .. (opts["label"] or divId) .. ": `#| " .. option.name .. "` is not an option of py-exercise"
      .. (option.suggestion and (" (did you mean `" .. option.suggestion .. "`?)") or "") .. " and is ignored.")
  end
end

----
-- Helper: split on ## TESTS ## sentinel. After the tests, `## RIGHT ##` and `## WRONG ##` start hidden sections (a model
-- answer, and a typical mistake for each `## WRONG ##`). They are returned as a third value and are not part of the tests.
-- A marker before `## TESTS ##`, or in a block without it, is an error: the code after it would be shown to learners.
----
local function trim(text)
  return text:match("^%s*(.-)%s*$")
end

-- A no-break space (U+00A0, typed with Option or AltGr + Space on some keyboards) counts as a space in a marker line.
local function plain(line)
  return (line:gsub("\194\160", " "))
end

local function hiddenKind(line)
  line = plain(line)
  local word = line:match("^[ \t]*##[ \t]*(%a+)[ \t]*##[ \t]*\r?$")
  word = word and word:upper()
  if word == "RIGHT" or word == "WRONG" then return word end
  return nil
end

-- After `## TESTS ##`, a line that is meant as a section marker but is not exactly `## RIGHT ##` or `## WRONG ##` would be read as test code,
-- and the answer under it would reach the page. These lines are caught:
--   (a) it starts with `#` and its first word is RIGHT or WRONG (any case, an optional S); with a single `#` the line holds nothing but
--       that word and `#`s, so a comment such as `# wrong type raises TypeError` stays a comment;
--   (b) it starts with two or more `#` and its first word is ANSWER, SOLUTION, MODEL or MISTAKE.
local function looksLikeHiddenMarker(line)
  line = plain(line)
  local hashes, typed = line:match("^%s*(#+)%s*(%a+)")
  if not hashes then return false end
  local word = typed:upper()
  local base = word:gsub("S$", "")
  if base == "RIGHT" or base == "WRONG" then
    -- A single `#` is a marker when the line holds nothing else, or when the first word is in capitals (`# RIGHT:`, `# WRONG 1`).
    if #hashes == 1 then return typed == word or line:match("^%s*#%s*%a+%s*#*%s*$") ~= nil end
    return true
  end
  return #hashes >= 2 and (word == "ANSWER" or word == "SOLUTION" or word == "MODEL" or word == "MISTAKE")
end

-- In a block that uses the sections, any `## ... ##` line is held to the same rule (the author has opted in).
local function looksLikeMarker(line)
  line = plain(line)
  return line:match("^[ \t]*##+[ \t]*[^#]-[ \t]*##+[ \t]*\r?$") ~= nil and line:match("%a") ~= nil
end

local function isTestsMarker(line)
  line = plain(line)
  return line:match("^[ \t]*##[ \t]*[Tt][Ee][Ss][Tt][Ss][ \t]*##[ \t]*\r?$") ~= nil
end

-- A line that is meant as `## TESTS ##` but is not: `## TESTS`, `## TEST ##`, `### TESTS ###`, `# TESTS`. The code under it would be shown to
-- learners. With a single `#`, only a word in capitals or a closing `#` counts, so that `# test` stays a comment (as for RIGHT and WRONG).
local function looksLikeTestsMarker(line)
  local hashes, typed, rest = plain(line):match("^%s*(#+)%s*(%a+)(.-)%s*$")
  if not hashes or not typed:upper():match("^TESTS?$") or rest:match("[^#:%s]") then return false end
  return #hashes > 1 or rest:find("#", 1, true) ~= nil or typed == typed:upper()
end

local function hasHiddenMarker(text)
  for line in (text .. "\n"):gmatch("(.-)\n") do
    if hiddenKind(line) then return true end
  end
  return false
end

local function splitCode(code, where)
  local before, after, found = {}, {}, false
  for line in (code .. "\n"):gmatch("(.-)\n") do
    if not found and isTestsMarker(line) then found = true
    else table.insert(found and after or before, line) end
  end
  local starter, tests = table.concat(before, "\n"), table.concat(after, "\n")
  if not found then
    for line in (code .. "\n"):gmatch("(.-)\n") do
      if looksLikeTestsMarker(line) then
        ctm.fail("py-exercise: " .. where .. ": the line `" .. trim(line) .. "` looks like the start of the tests, but that line is exactly `## TESTS ##`. "
          .. "Without it, the tests are shown to learners. If it is a comment, reword it.")
      end
    end
    if hasHiddenMarker(code) then
      ctm.fail("py-exercise: " .. where .. ": `## RIGHT ##` and `## WRONG ##` go after `## TESTS ##`; this exercise has no `## TESTS ##` line.")
    end
    return trim(code), "", nil
  end
  if hasHiddenMarker(starter) then
    ctm.fail("py-exercise: " .. where .. ": `## RIGHT ##` and `## WRONG ##` go after `## TESTS ##`, not before it (the code before it is shown to learners).")
  end
  local testLines, sections, current = {}, {}, nil
  local usesSections = hasHiddenMarker(tests)
  for line in (tests .. "\n"):gmatch("(.-)\n") do
    local kind = hiddenKind(line)
    if not kind and not isTestsMarker(line) and (looksLikeHiddenMarker(line) or (usesSections and looksLikeMarker(line))) then
      ctm.fail("py-exercise: " .. where .. ": the line `" .. trim(line) .. "` looks like a section marker, but the markers after `## TESTS ##` are exactly "
        .. "`## RIGHT ##` and `## WRONG ##` (repeat `## WRONG ##` for each mistake; no numbers, other words or missing `##`). "
        .. "If it is a comment in the tests, reword it so that it does not start like a marker.")
    end
    if kind then
      current = {kind = kind, lines = {}}
      table.insert(sections, current)
    elseif current then
      table.insert(current.lines, line)
    else
      table.insert(testLines, line)
    end
  end
  local hidden = nil
  if #sections > 0 then
    hidden = {wrong = {}}
    for _, section in ipairs(sections) do
      local text = trim(table.concat(section.lines, "\n"))
      if section.kind == "RIGHT" then
        if hidden.right ~= nil then
          ctm.fail("py-exercise: " .. where .. ": there is more than one `## RIGHT ##` section; an exercise has one model answer.")
        end
        hidden.right = text
      else
        table.insert(hidden.wrong, text)
      end
    end
  end
  return trim(starter), trim(table.concat(testLines, "\n")), hidden
end

-- The block text without the hidden sections (the whole text when there are none), so that the revision of an exercise
-- does not change when only a model answer or a typical mistake is edited.
local function visibleText(text)
  local kept = {}
  local afterTests, cut = false, false
  for line in (text .. "\n"):gmatch("(.-)\n") do
    if afterTests and hiddenKind(line) then cut = true; break end
    if isTestsMarker(line) then afterTests = true end
    table.insert(kept, line)
  end
  if not cut then return text end
  return (table.concat(kept, "\n"):gsub("%s+$", ""))
end

----
-- Hidden sections, run at render time by render_checks.py in native Python (the browser's own `violations` and `run`).
-- The exercises are collected while the blocks are read and checked in one Python start after the last one.
----
local renderChecks = {}

local function pythonCommands()
  local commands = {}
  local chosen = os.getenv("QUARTO_PYTHON")
  if chosen and chosen ~= "" then table.insert(commands, chosen) end
  for _, name in ipairs({"python3", "python", "py"}) do table.insert(commands, name) end
  return commands
end

-- A command that is not installed: pandoc.pipe raises a spawn error (not a table), or the shell reports 127 (Windows: 9009).
local function notFound(err)
  if type(err) ~= "table" then return true end
  return err.error_code == 127 or err.error_code == 9009
end

----
-- check(...) calls that cannot run (fewer than two values, an unknown keyword, ...) stop the render, all of the page's at once.
----
local checkCallProblems = {}

-- learnerCheck: the starter defines check (the learner writes it), so check(...) in the tests is the learner's function.
local function readCheckCalls(where, tests, learnerCheck)
  if learnerCheck then return end
  for _, found in ipairs(checkCalls.problems(tests)) do
    table.insert(checkCallProblems, "  - " .. where .. ": `" .. found.call .. "`: " .. found.problem .. ".")
  end
end

local function stopOnCheckCalls()
  if #checkCallProblems == 0 then return end
  ctm.fail("py-exercise: " .. (#checkCallProblems == 1 and "a test written with check(...) cannot run" or "tests written with check(...) cannot run")
    .. " (exercise: call: what is wrong):\n" .. table.concat(checkCallProblems, "\n")
    .. "\nA test case is check(value, expected), with an optional hint and tolerance: check(f(2), 4, \"A hint\", tol=1e-6).")
end

local function runRenderChecks()
  if #renderChecks == 0 then return end
  local input = quarto.json.encode({exercises = renderChecks})
  local script = quarto.utils.resolve_path("render_checks.py")
  local output, failures = nil, {}
  for _, command in ipairs(pythonCommands()) do
    local ok, result = pcall(pandoc.pipe, command, {script}, input)
    if ok then output = result; break end
    if not notFound(result) then
      -- Python started and the check itself crashed: another Python would only repeat it.
      ctm.fail("py-exercise: the check of the model answers and typical mistakes crashed (" .. command .. ": " .. tostring(result) .. "). "
        .. "Its error output is printed above.")
    end
    table.insert(failures, command)
  end
  if not output then
    ctm.fail("py-exercise: the exercises with `## RIGHT ##` or `## WRONG ##` sections need Python at render time, and none started (tried "
      .. table.concat(failures, ", ") .. "). Install Python, or set QUARTO_PYTHON to it.")
  end
  local decoded, answer = pcall(quarto.json.decode, output)
  if not decoded or type(answer) ~= "table" then
    ctm.fail("py-exercise: the check of the model answers and typical mistakes gave an answer that could not be read: " .. tostring(output):sub(1, 300))
  end
  if answer.error then
    ctm.fail("py-exercise: the model answers and typical mistakes could not be run: " .. tostring(answer.error))
  end
  local problems = {}
  for _, result in ipairs(answer.results or {}) do
    if result.skipped and result.skipped ~= "" then
      quarto.log.output("py-exercise: " .. result.label .. ": the model answer and typical mistakes were not run, because "
        .. result.skipped .. " is not installed for the Python that renders this page.")
    end
    for _, problem in ipairs(result.problems or {}) do
      table.insert(problems, "  - " .. result.label .. ": " .. problem)
    end
  end
  if #problems > 0 then
    ctm.fail("py-exercise: the exercise does not agree with its model answer and typical mistakes:\n" .. table.concat(problems, "\n")
      .. "\nFix the exercise (its tests, rules, or the answers after `## TESTS ##`).")
  end
end

----
-- Scripts and styles as cacheable HTML dependencies, once per page: ctm-libs'
-- Python runtime (MathExerciseRuntime) and message catalogue (CTMLocales) in
-- the head, then this extension's style, and its scripts at the end of the
-- body: the feedback adapter (with AI feedback) before py-exercise.js. The
-- runtime config is written inline before the body, so it exists when they run.
----
local function ensureExerciseSetup()
  if hasExerciseSetup then return end
  hasExerciseSetup = true

  local config = {
    submission    = submissionEnabled,
    submissionKey = submissionKey,
    lang          = lang,
    feedback      = feedbackEnabled,
    stopAfter     = stopAfter,
  }
  quarto.doc.include_text("before-body",
    "<script>window.__pyExerciseConfig = " .. scriptJson(config) .. ";</script>")

  ctm.layout.use()
  ctm.assets.use()
  ctm.runtime.page()
  ctm.locale.use("py-exercise")
  local version = extensionVersion()
  if feedbackEnabled then
    quarto.doc.add_html_dependency({
      name = "py-exercise-feedback",
      version = version,
      scripts = {{path = "py-exercise-feedback.js", afterBody = true}},
    })
  end
  quarto.doc.add_html_dependency({
    name = "py-exercise",
    version = version,
    stylesheets = {"py-exercise.css"},
    scripts = {{path = "py-exercise.js", afterBody = true}},
  })
end

----
-- Phase 1 – Meta: read the page's settings. ctm-libs combines them key by key
-- across _quarto.yml, profiles, _metadata.yml and the front matter.
----
local function Meta(meta)
  ctm.settings.load(meta)
  ctm.settings.declare("py-exercise", {"feedback", "forbidden-imports", "forbidden-keywords", "show-test-hints", "submission", "submission-key"})
  if not onPage() then return meta end
  lang = ctm.locale.resolve("py-exercise")
  -- `py-exercise: stop-after`, `ctm-assessment: stop-after`, 20 seconds.
  stopAfter = ctm.runtime.stopAfter("py-exercise")

  globalForbiddenImports  = ctm.settings.list("py-exercise", "forbidden-imports")
  globalForbiddenKeywords = ctm.settings.list("py-exercise", "forbidden-keywords")
  -- true or false; other values (accepted loosely before) warn and use the default.
  feedbackWanted, feedbackOrigin = ctm.settings.bool("py-exercise", "feedback", {loose = true, default = false})
  submissionEnabled = ctm.settings.bool("py-exercise", "submission", {loose = true, default = false})
  submissionKey = ctm.settings.string("py-exercise", "submission-key", {default = "py-exercise"})
  globalShowTestHints = ctm.settings.bool("py-exercise", "show-test-hints", {loose = true, default = true})
  return meta
end

----
-- Phase 2 – CodeBlock: transform {.py-exercise} code blocks.
----
-- An exercise block is written ```{.py-exercise} (the dot form, which every Quarto reads as a block for filters) or ```{py-exercise}
-- (the form of older pages, whose class Quarto keeps with its braces). Both mean the same; nothing else of the block differs.
local function isExerciseBlock(b)
  return b.classes:includes("py-exercise") or b.classes:includes("{py-exercise}")
end

-- An opening line with more than the older form allows, such as ```{py-exercise #first}, is no exercise for Quarto: the block would be printed with
-- its tests. Quarto reads some of these as a code block with that text as its class, others as inline code.
local function stopOnOpening(opening)
  if opening ~= "{py-exercise}" and opening:match("^{%s*%.?py%-exercise%f[^%w%-]") then
    ctm.fail("py-exercise: the opening line `" .. opening .. "` is not an exercise, and the block would be shown with its tests. "
      .. "Write `{.py-exercise}`; an id, other classes and attributes go after it: `{.py-exercise #my-id .my-class key=\"value\"}`.")
  end
end

local function Code(el)
  if el.text:find("#|", 1, true) or el.text:find("## TESTS ##", 1, true) then stopOnOpening(el.text:match("^{[^}]*}") or "") end
end

local function CodeBlock(el)
  for _, class in ipairs(el.classes) do stopOnOpening(class) end
  if not isExerciseBlock(el) then return el end
  if not onPage() then
    -- Other formats print the starter code, or an empty block to write in. The options, the tests and the answers stay out.
    local code, options = parseBlockOptions(el.text)
    warnUnknownOptions(options, options["label"] or "an exercise without a label")
    -- the same placement and check(...) checks as for HTML
    local starter, tests = splitCode(code, options["label"] or "an exercise")
    readCheckCalls(options["label"] or "an exercise", tests, checkCalls.defines(starter))
    local block = pandoc.CodeBlock(starter ~= "" and starter or ("\n"):rep(4), pandoc.Attr("", {"python"}))
    -- The id goes on a Div: Typst has no link target for a code block.
    return el.identifier ~= "" and pandoc.Div({block}, pandoc.Attr(el.identifier)) or block
  end

  ensureExerciseSetup()

  exerciseCounter = exerciseCounter + 1
  local divId = "py-exercise-" .. exerciseCounter

  local code, opts = parseBlockOptions(el.text)
  warnUnknownOptions(opts, divId)
  local starter, tests, hidden = splitCode(code, opts["label"] or divId)
  local learnerCheck = checkCalls.defines(starter)
  readCheckCalls(opts["label"] or divId, tests, learnerCheck)
  -- The umbrella collector receives exactly the fragments this component runs.
  -- It is initialized by the page hook, after this filter has been loaded.
  local imports = rawget(_G, "__ctmAuthorImports")
  if type(imports) == "table" and type(imports.add) == "function" then
    local origin = "py-exercise:" .. (opts["label"] or divId)
    imports.add({source = starter, packages = {}, origin = origin .. ":starter"})
    imports.add({source = tests, packages = {}, origin = origin .. ":tests"})
  elseif ctm.assets.mode() == "local" then
    ctm.fail("py-exercise: local asset builds require the CTM Assessment author-import collector. Update CTM Assessment: " .. INSTALL)
  end
  -- Record the Python exercise package group for preloading a clean exercise worker.
  -- Checks also load imports from the submitted code and the tests.
  ctm.python.add({source = starter .. "\n" .. tests, origin = "py-exercise:" .. (opts["label"] or divId), group = divId})
  -- Asked for, feedback needs the task, also in a build without AI feedback
  -- (both builds fail alike).
  if feedbackWanted and (not opts["task"] or opts["task"] == "") then
    assert(false, "py-exercise: shared feedback requires #| task: with the learner's assignment.")
  end

  local cellForbiddenImports  = splitCommaList(opts["forbidden-imports"])
  local cellForbiddenKeywords = splitCommaList(opts["forbidden-keywords"])
  local forbiddenImports  = mergeLists(globalForbiddenImports,  cellForbiddenImports)
  local forbiddenKeywords = mergeLists(globalForbiddenKeywords, cellForbiddenKeywords)

  -- The unchanged code block can be checked under different page-wide rules.
  -- Mark that saved result outdated before a learner explicitly checks again.
  local source = pandoc.utils.sha1(quarto.json.encode({
    visibleText(el.text), sortedRules(forbiddenImports), sortedRules(forbiddenKeywords)
  })):sub(1, 16)
  local storage = ctm.ui.exercise({
    component = "py-exercise", id = opts["label"], block = el, source = source, save = opts["save"],
  })

  if hidden then
    table.insert(renderChecks, {
      label = opts["label"] or divId, ["forbidden-imports"] = forbiddenImports, ["forbidden-keywords"] = forbiddenKeywords,
      tests = tests, right = hidden.right, wrong = hidden.wrong, ["learner-check"] = learnerCheck or nil,
    })
  end

  -- Per-cell show-hints: "false" disables hints; anything else (or absent) keeps global default
  local cellShowTestHints = globalShowTestHints
  if opts["show-test-hints"] then
    cellShowTestHints = not (opts["show-test-hints"] == "false")
  end

  -- The policy name is checked whenever feedback is asked for; a build without
  -- AI feedback (P22) leaves out every field that only AI feedback reads.
  local selection = feedbackWanted and ctm.feedback.selection(el, opts) or nil
  local ai = ctm.feedback.enabled()
  local exerciseData = {
    id                = exerciseCounter,
    starter           = starter,
    tests             = tests,
    label             = opts["label"]   or divId,
    storeId           = opts["label"],
    source            = source,
    save              = storage.save,
    caption           = opts["caption"] or nil,
    forbiddenImports  = forbiddenImports,
    forbiddenKeywords = forbiddenKeywords,
    showTestHints     = cellShowTestHints,
    learnerCheck      = learnerCheck or nil,
    task              = ai and opts["task"] or nil,
    policySelection   = feedbackEnabled and selection or nil,
    feedbackContext   = feedbackEnabled and ctm.feedback.context(el, opts) or nil,
    feedbackLanguage  = ai and (opts["feedback-language"] or lang) or nil,
    learnerLevel      = ai and (opts["learner-level"] or "") or nil,
  }

  local dataJson = scriptJson(exerciseData)

  local noscriptMsg = ctm.locale.text("py-exercise", "noscript", lang)
  local attributes = {}
  for _, name in ipairs({"data-ctm-component", "data-ctm-id", "data-ctm-runtime-id", "data-ctm-source", "data-ctm-save"}) do
    local value = tostring(storage.attributes[name] or "")
    value = value:gsub("&", "&amp;"):gsub('"', "&quot;"):gsub("<", "&lt;"):gsub(">", "&gt;")
    attributes[#attributes + 1] = name .. '="' .. value .. '"'
  end
  local html = table.concat({
    '<div class="py-exercise-cell" id="' .. divId .. '" ' .. table.concat(attributes, " ") .. '>',
    '  <noscript>',
    '    ' .. noscriptMsg,
    '  </noscript>',
    '</div>',
    '<script>',
    '(window.__pyExercises = window.__pyExercises || []).push(' .. dataJson .. ');',
    '</script>',
  }, "\n")

  return pandoc.RawBlock("html", html)
end

return {
  { Pandoc = function(doc)
      if not onPage() then return doc end
      local exercises = false
      doc.blocks:walk({CodeBlock = function(b)
        if isExerciseBlock(b) then exercises = true end
      end})
      -- Check before Meta/settings preflight can obscure the missing capability.
      if exercises then requireAssets() end
      return doc
    end },
  { Meta = Meta },
  { Pandoc = function(doc)
      if not onPage() then return doc end
      if ctm.progress and ctm.progress.prepare then return ctm.progress.prepare(doc) end
      return doc
    end },
  -- A page that uses JSXGraph without the extension stops here; then decide
  -- whether AI feedback is needed, before callouts are marked for it.
  { Pandoc = function(doc)
      if not onPage() then return doc end
      ctm.deps.requireUsed(doc, "py-exercise")
      local exercises = false
      doc.blocks:walk({CodeBlock = function(b) if isExerciseBlock(b) then exercises = true end end})
      -- A build without AI feedback refuses it and names it in its build message.
      feedbackEnabled = ctm.feedback.request("py-exercise", feedbackWanted and exercises,
        "feedback: true" .. (feedbackOrigin and (" in " .. feedbackOrigin) or ""))
      needFeedback = feedbackWanted or ctm.deps.uses(doc)["ai-feedback"] == true
      return doc
    end },
  { Callout = function(c)
      if needFeedback and onPage() then
        return ctm.feedback.markCallout(c)
      end
      return c
    end },
  { Pandoc = function(doc)
      if needFeedback and onPage() then
        return ctm.feedback.prepare(doc)
      end
      return doc
    end },
  { CodeBlock = CodeBlock, Code = Code },
  { Pandoc = function(doc)
      stopOnCheckCalls()  -- in every format, before any answer is run
      if not onPage() then return doc end
      runRenderChecks()
      return doc
    end },
  { Pandoc = function(doc)
      if not onPage() then return doc end
      return ctm.ui.finalize(doc)
    end },
}
