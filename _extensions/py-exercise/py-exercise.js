(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  // Each checked program owns an unpublished worker. Notebook cells retain
  // their page-wide interpreter; neither kind of activity changes the other.
  function loadScript(src) { return globalThis.MathExerciseRuntime.loadScript(src); }
  function runtimeUnavailable(error) {
    return error && (error.code === 'pyodide-timeout' || error.code === 'python-worker-missing' ||
      error.code === 'python-runtime-unavailable' || /^Failed to load: https?:/.test(String(error.message || '')));
  }

  var unusedWorker = null;
  var queue = Promise.resolve();
  var queued = 0;
  function exercisePackages(id) {
    try {
      var entry = document.getElementById('ctm-python-preload');
      var groups = entry && JSON.parse(entry.textContent).groups || {};
      var names = groups['py-exercise-' + id];
      return Array.isArray(names) ? names : [];
    } catch (error) { return []; }
  }
  function startPython(packages) {
    var runtime = globalThis.MathExerciseRuntime;
    return Promise.resolve().then(function () {
      if (!globalThis.CTMWorker || typeof globalThis.CTMWorker.start !== 'function') {
        var error = new Error('The Python worker dependency is missing. Reinstall CTM Assessment.');
        error.code = 'python-worker-missing';
        throw error;
      }
      // The shared loader can reuse verified package files, not Python objects.
      // Do not publish this worker or pick up the notebook's page packages.
      return globalThis.CTMWorker.start({
        indexURL: runtime.indexURL, publish: false, page: false,
        background: {optional: packages || []}, loadTimeout: runtime.loadTimeout
      });
    });
  }
  function preloadPython(id) {
    if (unusedWorker || queued) return;
    var started = unusedWorker = startPython(exercisePackages(id));
    started.catch(function (error) {
      if (unusedWorker === started) unusedWorker = null;
      console.warn('py-exercise: Python preload failed (the next Check retries):', error);
    });
    // A readiness promise for this unused worker's background packages.
    // Exposes no interpreter and does not make the editors wait.
    globalThis.CTMPyExercisePreloaded = started.then(function (py) { return py.whenSetup; }).then(function () {});
    // The first Check can consume the worker before optional preloading ends.
    globalThis.CTMPyExercisePreloaded.catch(function () {});
  }
  function releaseAttempt(attempt, reason) {
    var py = attempt.py;
    attempt.py = null;
    if (py) py.terminate(reason);
  }
  function stopAttempt(attempt) {
    attempt.stopped = true;
    if (attempt.cancel) attempt.cancel(new Error('Python operation was cancelled.'));
    releaseAttempt(attempt, 'Stopped by the learner');
  }
  function pythonTransaction(run, handlers, attempt) {
    attempt = attempt || {};
    // Limit the page to one active exercise worker rather than starting many
    // copies of Pyodide at once. A queued check can be cancelled independently.
    var cancelled = new Promise(function (_, reject) { attempt.cancel = reject; });
    queued++;
    var current = queue.then(async function () {
      if (attempt.stopped) throw new Error('Python operation was cancelled.');
      attempt.onDequeue?.();
      var started = unusedWorker || startPython(attempt.packages);
      unusedWorker = null;  // the preloaded worker is consumed at most once
      var py;
      try {
        py = await started;
        attempt.py = py;
        if (attempt.stopped) throw new Error('Python operation was cancelled.');
        return await globalThis.MathExerciseRuntime.transaction(py, function () { return run(py); }, handlers);
      } finally {
        releaseAttempt(attempt, 'Python exercise finished');
      }
    });
    current = current.finally(function () { queued--; });
    queue = current.catch(function () {});
    return Promise.race([current, cancelled]).finally(function () { attempt.cancel = null; });
  }

  // Monaco is normally already loaded by the pyodide extension. If not (standalone
  // use), the shared resolver supplies the same pinned package in both modes.
  async function ensureMonaco() {
    var assetBase = CTMAssets.url('monaco-editor', 'min/vs');
    if (typeof require === 'undefined') {
      await loadScript(assetBase + '/loader.js');
    }
    require.config({ paths: { vs: assetBase } });
    await new Promise(function (resolve, reject) {
      require(['vs/editor/editor.main'], function () { resolve(); }, reject);
    });
  }

  // A script tag that already failed never fires again; do not wait forever.
  function withTimeout(promise, ms, message) {
    return Promise.race([promise, new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error(message)); }, ms);
    })]);
  }

  // Monaco has ONE theme for all editors on the page: every create({theme})
  // switches every editor, including those of pyodide-interaktiv. So the theme
  // must follow Quarto's dark mode (body.quarto-dark/-light), not be fixed.
  function monacoTheme() {
    var cls = document.body.classList;
    if (cls.contains('quarto-dark')) return 'vs-dark';
    if (cls.contains('quarto-light')) return 'vs';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'vs-dark' : 'vs';
  }

  // Follow theme toggles live (also needed standalone, without pyodide-interaktiv)
  var themeObserverStarted = false;
  function watchMonacoTheme() {
    if (themeObserverStarted) return;
    themeObserverStarted = true;
    new MutationObserver(function () {
      if (window.monaco) monaco.editor.setTheme(monacoTheme());
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------------------------------------------------------------------------
  // Submission state + locale
  // ---------------------------------------------------------------------------

  var submissionConfig = window.__pyExerciseConfig || { submission: false, submissionKey: 'py-exercise', lang: 'en' };
  // Interface texts: ctm-libs' message catalogue (locales/py-exercise.js),
  // compiled for the page's language (an unknown language gives English).
  var L = CTMLocales.table('py-exercise', submissionConfig.lang);
  var StoreText = CTMLocales.table('ui', submissionConfig.lang);

  function assetMessage(name) {
    return L[name + (globalThis.CTM_ASSETS && globalThis.CTM_ASSETS.mode === 'local' ? 'Local' : '')];
  }

  // Map of exercise label → { label, passed, total, tests: [bool, ...] }
  var exerciseResults = {};

  // Map of exercise label → Monaco editor instance
  var exerciseEditors = {};

  // ---------------------------------------------------------------------------
  // Python: the checker, runner and encoder live in a private module.
  // A check runs once in a fresh interpreter and a fresh names dictionary;
  // the student program and its tests use that dictionary together. Its
  // worker is discarded after the check, even on error or Stop. The guard
  // still restores the local runner's state during cleanup, but independence
  // of checks does not rely on a list of library settings to restore.
  // A browser-side self-check is for practice, not evidence of achievement.
  // ---------------------------------------------------------------------------
  var PY_MODULE = '_ctm_py_exercise';
  var MODULE_PY = [
    "import ast as _ast, io as _io, json as _json, base64 as _b64, sys as _sys, traceback as _traceback",
    "import cmath as _cmath, keyword as _keyword, math as _math, numbers as _numbers, re as _re",
    "try:",
    "    import _ctm_guard",
    "except ImportError:  # native test runners",
    "    _ctm_guard = None",
    "",
    "# Each forbidden statement with its variants: async for and async with, try with except*, yield from.",
    "_KW_NODES = {",
    "    \"for\": (_ast.For, _ast.AsyncFor), \"while\": (_ast.While,), \"with\": (_ast.With, _ast.AsyncWith),",
    "    \"lambda\": (_ast.Lambda,), \"class\": (_ast.ClassDef,), \"global\": (_ast.Global,), \"nonlocal\": (_ast.Nonlocal,),",
    "    \"try\": (_ast.Try,) + ((_ast.TryStar,) if hasattr(_ast, \"TryStar\") else ()),",
    "    \"raise\": (_ast.Raise,), \"del\": (_ast.Delete,), \"assert\": (_ast.Assert,), \"yield\": (_ast.Yield, _ast.YieldFrom),",
    "}",
    "",
    "def violations(code, forbidden_imports, forbidden_keywords, messages):",
    "    found = []",
    "    def add(message):",
    "        if message not in found:",
    "            found.append(message)",
    "    try:",
    "        tree = _ast.parse(code)",
    "    except SyntaxError:",
    "        return found",
    "    for node in _ast.walk(tree):",
    "        if isinstance(node, _ast.Import):",
    "            for alias in node.names:",
    "                top = alias.name.split(\".\")[0]",
    "                if top in forbidden_imports:",
    "                    add(messages[\"forbidden_import\"].format(top))",
    "        elif isinstance(node, _ast.ImportFrom):",
    "            if node.module:",
    "                top = node.module.split(\".\")[0]",
    "                if top in forbidden_imports:",
    "                    add(messages[\"forbidden_import\"].format(top))",
    "        elif isinstance(node, _ast.Call):",
    "            if isinstance(node.func, _ast.Name) and node.func.id in forbidden_keywords:",
    "                add(messages[\"forbidden_function\"].format(node.func.id))",
    "            elif isinstance(node.func, _ast.Attribute) and node.func.attr in forbidden_keywords:",
    "                add(messages[\"forbidden_method\"].format(node.func.attr))",
    "        else:",
    "            for keyword, node_type in _KW_NODES.items():",
    "                if keyword in forbidden_keywords and isinstance(node, node_type):",
    "                    add(messages[\"forbidden_keyword\"].format(keyword))",
    "    return found",
    "",
    "# check(value, expected, hint=None, *, tol=1e-8): one test case. The tests get it after the learner's code has run.",
    "# The sentences of a failed case without a hint are ctm-libs' texts msgCheckValue, msgCheckNone and msgCheckShape",
    "# (passed in with the other messages); these English ones are for a build without a page language.",
    "_CHECK_TEXTS = {",
    "    \"check_value\": \"`{call}` should give {expected}, but gave {got}.\",",
    "    \"check_none\": \"`{call}` gave nothing. Is a `return` missing?\",",
    "    \"check_shape\": \"`{call}` should give a result of size {expected}, but its size is {got}.\",",
    "}",
    "_CHECK_AT = \"__ctm_check_at__\"  # the name the rewritten test calls use; check(...) becomes __ctm_check_at__(check, site, shared)(...)",
    "_SHOWN = 80  # about this many characters of one value in a message",
    "",
    "def _plain(x):",
    "    # numpy scalars and 0-d arrays as the Python value they hold (bool, int, float, complex, str), a numpy matrix as an",
    "    # array (its rows are then lists of numbers, not matrices again); other values unchanged",
    "    np = _sys.modules.get(\"numpy\")",
    "    if np is not None:",
    "        if isinstance(x, np.matrix):",
    "            x = np.asarray(x)",
    "        if isinstance(x, np.ndarray) and x.ndim == 0:",
    "            x = x[()]",
    "        if isinstance(x, np.generic):",
    "            try:",
    "                return x.item()",
    "            except Exception:",
    "                return x",
    "    return x",
    "",
    "def _exact_number(x):",
    "    # An exact SymPy number that is not a Python number (sqrt(2), pi, 1 + I, oo) as the float or complex it stands for, so",
    "    # that it counts by its value against an expected number; other values unchanged, also an unevaluated derivative,",
    "    # integral, limit, sum or product.",
    "    sympy = _sys.modules.get(\"sympy\")",
    "    if sympy is None or isinstance(x, _numbers.Complex) or not isinstance(x, sympy.Expr):",
    "        return x",
    "    try:",
    "        if not x.is_number or x.has(sympy.Derivative, sympy.Integral, sympy.Limit, sympy.Sum, sympy.Product):",
    "            return x",
    "        try:",
    "            number = float(x)",
    "        except TypeError:  # not a real number",
    "            number = complex(x)",
    "        # SymPy gives inf for a finite number too large for a float (exp(1000)), and nan parts for zoo: those stay as they are",
    "        if _cmath.isfinite(number) or x is sympy.nan or (x.is_infinite and isinstance(number, float) and _math.isinf(number)):",
    "            return number",
    "    except Exception:",
    "        pass",
    "    return x",
    "",
    "def _as_expected(value, expected):",
    "    # The value as the rules compare it with the expected value: an exact SymPy number against a number is that number",
    "    if isinstance(expected, _numbers.Complex) and not isinstance(expected, bool):",
    "        return _exact_number(value)",
    "    return value",
    "",
    "def _is_real(x):",
    "    return isinstance(x, _numbers.Real) and not isinstance(x, bool)",
    "",
    "def _is_sequence(x):",
    "    np = _sys.modules.get(\"numpy\")",
    "    return isinstance(x, (list, tuple)) or (np is not None and isinstance(x, np.ndarray) and x.ndim > 0)",
    "",
    "def _special(x, test):",
    "    if isinstance(x, _numbers.Integral):",
    "        return False",
    "    try:",
    "        return test(x)",
    "    except (TypeError, ValueError, OverflowError):",
    "        return False",
    "",
    "def _numeric_ratio(x):",
    "    # SymPy compares the form of two numbers with ==. Compare their exact values instead.",
    "    from fractions import Fraction",
    "    sp = _sys.modules.get(\"sympy\")",
    "    if hasattr(x, \"as_integer_ratio\"):",
    "        return Fraction(*x.as_integer_ratio())",
    "    return Fraction(sp.Rational(x) if sp is not None and isinstance(x, sp.Number) else x)",
    "",
    "def _close(value, expected, tol):",
    "    # value and expected are real numbers: NaN matches NaN, an infinity only itself",
    "    if _special(expected, _math.isnan):",
    "        return _special(value, _math.isnan)",
    "    if _special(expected, _math.isinf) or _special(value, _math.isinf) or _special(value, _math.isnan):",
    "        return bool(value == expected)",
    "    if tol == 0:",
    "        return _numeric_ratio(value) == _numeric_ratio(expected)",
    "    try:",
    "        return bool(abs(value - expected) <= tol * max(1, abs(expected)))",
    "    except OverflowError:  # keep very large integers out of floating point",
    "        from fractions import Fraction",
    "        return abs(Fraction(value) - Fraction(expected)) <= Fraction(tol) * max(1, abs(Fraction(expected)))",
    "",
    "def _close_complex(value, expected, tol):",
    "    if _cmath.isfinite(expected):",
    "        if tol == 0:",
    "            if _is_real(value):",
    "                return expected.imag == 0 and _close(value, expected.real, 0)",
    "            return bool(value == expected)",
    "        try:",
    "            return bool(abs(value - expected) <= tol * max(1, abs(expected)))",
    "        except OverflowError:",
    "            scale = max(1, abs(expected.real), abs(expected.imag))",
    "            return abs(value / scale - expected / scale) <= tol * max(1 / scale, abs(expected / scale))",
    "    value = complex(value)  # a NaN or infinite part: part by part",
    "    return _close(value.real, expected.real, tol) and _close(value.imag, expected.imag, tol)",
    "",
    "def _same_arrays(value, expected, tol):",
    "    # Two numeric numpy arrays, compared at once by the same rules; None: compare item by item.",
    "    np = _sys.modules.get(\"numpy\")",
    "    if np is None or not (isinstance(value, np.ndarray) and isinstance(expected, np.ndarray)):",
    "        return None",
    "    if np.ma.isMaskedArray(value) or np.ma.isMaskedArray(expected):",
    "        return None  # a reduction would silently skip missing items",
    "    want, have = expected.dtype.kind, value.dtype.kind",
    "    if want not in \"biufc\" or have not in \"biufc\":",
    "        return None",
    "    if value.shape != expected.shape:",
    "        return False",
    "    if expected.size == 0:",
    "        return True",
    "    if want == \"b\":",
    "        return have == \"b\" and bool(np.array_equal(value, expected))",
    "    if have == \"b\" or (have == \"c\" and want != \"c\"):",
    "        return False",
    "    for array in (value, expected):",
    "        if array.dtype.kind in \"iu\" and np.abs(array.astype(float)).max() >= 2.0 ** 53:",
    "            return None",
    "    if want == \"c\":",
    "        if not np.all(np.isfinite(expected)):",
    "            return None  # a NaN or infinite part: item by item",
    "        value, expected = value.astype(complex), expected.astype(complex)",
    "        if not np.all(np.isfinite(np.abs(expected))):",
    "            return None  # magnitude too large even though both parts are finite",
    "    else:",
    "        value, expected = value.astype(float), expected.astype(float)",
    "    with np.errstate(all=\"ignore\"):",
    "        finite = np.isfinite(expected)",
    "        ok = finite & (np.abs(value - expected) <= tol * np.maximum(1, np.abs(expected)))",
    "        if want != \"c\":  # NaN matches NaN, an infinity only itself",
    "            ok |= (np.isnan(expected) & np.isnan(value)) | (np.isinf(expected) & (value == expected))",
    "    return bool(np.all(ok))",
    "",
    "def _same(value, expected, tol):",
    "    # The rules of check(): the expected value decides what counts as the same.",
    "    value, expected = _plain(value), _plain(expected)",
    "    value = _as_expected(value, expected)",
    "    try:",
    "        if isinstance(expected, bool):",
    "            return isinstance(value, bool) and value == expected",
    "        if _is_real(expected):",
    "            return _is_real(value) and _close(value, expected, tol)",
    "        if isinstance(expected, _numbers.Complex):",
    "            return isinstance(value, _numbers.Number) and not isinstance(value, bool) and _close_complex(value, expected, tol)",
    "        if _is_sequence(expected):",
    "            if not _is_sequence(value):",
    "                return False",
    "            at_once = _same_arrays(value, expected, tol)",
    "            if at_once is not None:",
    "                return at_once",
    "            if len(value) != len(expected) or (_has_array(value, expected) and _shape(value) != _shape(expected)):",
    "                return False  # also [] against an array of 0 rows of 3",
    "            return all(_same(v, e, tol) for v, e in zip(value, expected))",
    "        if isinstance(expected, dict):",
    "            return isinstance(value, dict) and value.keys() == expected.keys() and all(_same(value[k], expected[k], tol) for k in expected)",
    "        if isinstance(expected, str):",
    "            return isinstance(value, str) and value == expected",
    "        if expected is None:",
    "            return value is None",
    "        same = value == expected",
    "        if isinstance(same, bool):",
    "            return same",
    "        # An answer item by item (a pandas Series or DataFrame): the same type, and equal as its equals() says",
    "        equals = getattr(expected, \"equals\", None)",
    "        if type(value) is type(expected) and callable(equals):",
    "            return bool(equals(value))",
    "        return bool(same)",
    "    except Exception:  # a comparison the value does not support: not the same",
    "        return False",
    "",
    "def _has_array(*values):",
    "    np = _sys.modules.get(\"numpy\")",
    "    return np is not None and any(isinstance(x, np.ndarray) for x in values)",
    "",
    "def _shape(x):",
    "    # The size of a list, tuple or array in each direction ((2, 3): two rows of three), or None when the rows differ.",
    "    np = _sys.modules.get(\"numpy\")",
    "    if np is not None and isinstance(x, np.ndarray) and (x.dtype != object or not x.size):",
    "        return tuple(x.shape)",
    "    inner = None",
    "    for item in x:",
    "        item = _plain(item)",
    "        size = _shape(item) if _is_sequence(item) else ()",
    "        if size is None or (inner is not None and size != inner):",
    "            return None",
    "        inner = size",
    "    return (len(x),) + (inner or ())",
    "",
    "_WHOLE_DIGITS = 15  # with 6 significant digits, an integer with more digits is shown as a float would be (1.23457e+17)",
    "",
    "def _digits(number, digits):",
    "    # A real number with this many significant digits (1.23457e+06 with 6), also an integer too large for a float",
    "    try:",
    "        return format(float(number), \".%dg\" % digits)",
    "    except OverflowError:",
    "        import decimal",
    "        context = decimal.Context(prec=digits)",
    "        return format(context.plus(decimal.Decimal(int(number))).normalize(context), \"e\")",
    "",
    "def _number(x, digits, plain):",
    "    # A number as a message shows it, or None when x is no number. digits: the significant digits of a number that is",
    "    # not a whole number (None: all of them). plain: every real number, also an integer, with these digits and no .0,",
    "    # to see whether two values read the same. Otherwise an integer is whole (with 6 digits only up to 15 digits) and",
    "    # a whole float ends in .0 (2.0, but 131420 for 131419.58 with 6 digits).",
    "    if isinstance(x, _numbers.Integral):",
    "        if plain:",
    "            return _digits(x, digits)",
    "        try:",
    "            text = str(int(x))",
    "        except ValueError:  # more digits than Python writes",
    "            return _digits(x, 6) if digits == 6 else \"<an integer with more than 4000 digits>\"",
    "        return text if digits != 6 or len(text.lstrip(\"-\")) <= _WHOLE_DIGITS else _digits(x, 6)",
    "    if not isinstance(x, (_numbers.Real, _numbers.Complex)):",
    "        return None",
    "    try:",
    "        number = float(x) if isinstance(x, _numbers.Real) else complex(x)",
    "    except Exception:",
    "        return None",
    "    if isinstance(number, complex):",
    "        if plain and number.imag == 0:",
    "            return _number(number.real, digits, plain)",
    "        return repr(number) if digits is None else \"(\" + format(number, \".%dg\" % digits) + \")\"",
    "    if digits is None:",
    "        return repr(number)",
    "    text = _digits(number, digits)",
    "    whole = not plain and number.is_integer() and text.lstrip(\"-\").isdigit()",
    "    return text + \".0\" if whole else text",
    "",
    "def _render(x, room, digits=6, plain=False):",
    "    # (text, whole, shown): x as a message shows it in about `room` characters (a long list cut with ...), whether",
    "    # nothing of it was cut, and for a list, tuple, array or dictionary how many of its first items are shown whole.",
    "    x = _plain(x)",
    "    if isinstance(x, bool) or x is None:",
    "        return repr(x), True, None",
    "    text = _number(x, digits, plain)",
    "    if text is not None:",
    "        return text, True, None",
    "    if _is_sequence(x) or isinstance(x, dict):",
    "        if isinstance(x, dict):",
    "            left, right, items = \"{\", \"}\", ((_render(k, room, digits, plain), x[k]) for k in x)",
    "        else:",
    "            left, right = (\"(\", \")\") if isinstance(x, tuple) else (\"[\", \"]\")",
    "            items = ((None, item) for item in x)",
    "        parts, shown, whole, room = [], 0, True, room - 5  # the brackets, and \", ...\" if it is cut",
    "        for key, item in items:",
    "            key, key_whole = (key[0] + \": \", key[1]) if key else (\"\", True)",
    "            gap = 2 if parts else 0",
    "            text, item_whole, _ = _render(item, room - gap - len(key), digits, plain)",
    "            text = key + text",
    "            if gap + len(text) > room:",
    "                parts.append(\"\\u2026\")",
    "                whole = False",
    "                break",
    "            parts.append(text)",
    "            room -= gap + len(text)",
    "            if key_whole and item_whole and shown == len(parts) - 1:",
    "                shown += 1",
    "            whole = whole and key_whole and item_whole",
    "        if isinstance(x, tuple) and len(x) == 1 and parts != [\"\\u2026\"]:",
    "            parts[0] += \",\"",
    "        return left + \", \".join(parts) + right, whole, shown",
    "    try:",
    "        text = repr(x)",
    "    except Exception:",
    "        text = object.__repr__(x)",
    "    if type(x) is not str:  # on one line (a text in quotes is already, and keeps its spaces)",
    "        text = \" \".join(text.split())",
    "    if len(text) <= max(room, 8):",
    "        return text, True, None",
    "    return text[:max(room, 8) - 1] + \"\\u2026\", False, None",
    "",
    "def _show(x, room, digits=6, plain=False):",
    "    # x as a message shows it, in about `room` characters: see _render",
    "    return _render(x, room, digits, plain)[0]",
    "",
    "def _reads_the_same(value, expected, digits=6):",
    "    # Whether two values read the same with this many significant digits of every number (2 and 2.0000001 with 6)",
    "    if isinstance(value, (str, bytes)) and type(value) is type(expected):",
    "        # Compare visible contents even when repr chose different outer quotes.",
    "        offset = 2 if isinstance(value, bytes) else 1",
    "        if len(repr(value)) > _SHOWN and len(repr(expected)) > _SHOWN:",
    "            return repr(value)[offset:_SHOWN-1] == repr(expected)[offset:_SHOWN-1]",
    "    return _show(value, _SHOWN, digits, plain=True) == _show(expected, _SHOWN, digits, plain=True)",
    "",
    "def _told_apart(expected, value):",
    "    # The two values with as many digits as it takes to tell them apart, up to 15; else each float as Python writes it",
    "    # (0.3 and 0.30000000000000004), and every digit of an integer",
    "    digits = next((digits for digits in range(7, 16) if not _reads_the_same(value, expected, digits)), None)",
    "    return _show(expected, _SHOWN, digits), _show(value, _SHOWN, digits)",
    "",
    "_BEFORE = 10  # two texts that read the same up to the cut are shown from about this many characters before their first difference",
    "",
    "def _text_from(value, expected):",
    "    # For two texts (or two bytes values) that read the same up to the cut: the place to show them from, a little before the",
    "    # first character that differs and late enough that they read differently from there. None for other values.",
    "    if not (isinstance(value, str) and isinstance(expected, str) or isinstance(value, bytes) and isinstance(expected, bytes)):",
    "        return None",
    "    first = next((k for k, (v, e) in enumerate(zip(value, expected)) if v != e), min(len(value), len(expected)))",
    "    return next((start for start in range(max(0, first - _BEFORE), first) if not _reads_the_same(value[start:], expected[start:])), first)",
    "",
    "def _size(shape):",
    "    return \"\\u00d7\".join(str(n) for n in shape)",
    "",
    "def _first_difference(value, expected, tol):",
    "    # Where two values of the same length (or dictionaries with the same keys) first differ, or None:",
    "    # (key or index as written after the call, its place among the items of expected and of value, value's item, expected's item).",
    "    value, expected = _plain(value), _plain(expected)",
    "    if _is_sequence(value) and _is_sequence(expected) and len(value) == len(expected):",
    "        for index, (v, e) in enumerate(zip(value, expected)):",
    "            if not _same(v, e, tol):",
    "                return \"[%d]\" % index, index, index, v, e",
    "    if isinstance(value, dict) and isinstance(expected, dict) and value.keys() == expected.keys():",
    "        for place, key in enumerate(expected):",
    "            if not _same(value[key], expected[key], tol):",
    "                return \"[%s]\" % _show(key, _SHOWN), place, list(value).index(key), value[key], expected[key]",
    "    return None",
    "",
    "def _check_failure(texts, site, value, expected, tol, top=True):",
    "    # The sentence for a failed case: no value, a size that differs, or the expected value and what the code gave.",
    "    # site: the text of the first argument of check(...), and whether an index can follow it as written (f(x)[2], not a + b[2]).",
    "    call, atom = site",
    "    value, expected = _plain(value), _plain(expected)",
    "    value = _as_expected(value, expected)",
    "    if top and value is None and expected is not None:",
    "        return texts[\"check_none\"].format(call=call)",
    "    if _is_sequence(value) and _is_sequence(expected):",
    "        want, have = _shape(expected), _shape(value)",
    "        if want is not None and have is not None and want != have:",
    "            return texts[\"check_shape\"].format(call=call, expected=_size(want), got=_size(have))",
    "    want, _, want_shown = _render(expected, _SHOWN)",
    "    have, _, have_shown = _render(value, _SHOWN)",
    "    found = _first_difference(value, expected, tol)",
    "    if found is not None:",
    "        # The whole values show where they differ only when that item is shown whole in both and reads differently there;",
    "        # otherwise the sentence names the first item that differs.",
    "        where, in_expected, in_value, item, wanted = found",
    "        if not (in_expected < want_shown and in_value < have_shown and not _reads_the_same(item, wanted)):",
    "            return _check_failure(texts, ((call if atom else \"(\" + call + \")\") + where, True), item, wanted, tol, False)",
    "    elif _reads_the_same(value, expected):",
    "        start = _text_from(value, expected)",
    "        if start is not None:  # two long texts that differ after the cut: from shortly before the difference, as f(x)[90:]",
    "            return _check_failure(texts, ((call if atom else \"(\" + call + \")\") + \"[%d:]\" % start, True), value[start:], expected[start:], tol, False)",
    "        want, have = _told_apart(expected, value)",
    "        if isinstance(expected, bool) and want == have:",
    "            have += \" (\" + type(value).__name__ + \")\"",
    "    return texts[\"check_value\"].format(call=call, expected=want, got=have)",
    "",
    "_NO_CHECK = object()  # the learner's code defined no check",
    "",
    "class _ValueMismatch(AssertionError):",
    "    pass",
    "",
    "def _checker(messages, learner=_NO_CHECK):",
    "    # check for one run of the tests, the function the rewritten calls use to give it the text of their first argument,",
    "    # and a switch for the test that runs (see run): while it is on, a call whose check is the shared name (no def, lambda,",
    "    # class or comprehension around it gives check a meaning of its own) is graded by py-exercise's check.",
    "    # learner: a check of the learner's own (a helper in their code). Their code keeps calling it; a check(...) call of the",
    "    # tests that reaches it is graded by py-exercise's check instead.",
    "    texts = {key: messages.get(key) or text for key, text in _CHECK_TEXTS.items()}",
    "    def case(site):",
    "        def check(value, expected, hint=None, *, tol=1e-8):",
    "            if hint is not None and not isinstance(hint, str):",
    "                raise TypeError(\"check(): the third value is the hint and must be a text in quotes; write a tolerance as tol=%r\" % (hint,))",
    "            if isinstance(tol, bool) or not isinstance(tol, _numbers.Real) or not tol >= 0:",
    "                raise TypeError(\"check(): tol must be a number 0 or larger, for example tol=1e-6\")",
    "            if _same(value, expected, tol):",
    "                return True",
    "            if hint:",
    "                raise AssertionError(hint)",
    "            raise _ValueMismatch(_check_failure(texts, site or (\"value\", True), value, expected, tol))",
    "        check.__qualname__ = \"check\"  # as Python names it in an error: check() missing 1 required positional argument",
    "        return check",
    "    check = case(None)",
    "    grading = [False]",
    "    def at(function, site, shared=False):",
    "        return case(site) if (shared and grading[0]) or function is check or function is learner else function",
    "    return check, at, grading",
    "",
    "def _binds_check(statement):",
    "    # Whether a test statement gives the name check a meaning of its own (def check, check = ..., for check in, import ... as check;",
    "    # not a parameter: see _names_check)",
    "    for node in _ast.walk(statement):",
    "        if isinstance(node, _ast.Name) and node.id == \"check\" and not isinstance(node.ctx, _ast.Load):",
    "            return True",
    "        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef)) and node.name == \"check\":",
    "            return True",
    "        if isinstance(node, _ast.alias) and (node.asname or node.name.split(\".\")[0]) == \"check\":",
    "            return True",
    "        if isinstance(node, (_ast.Global, _ast.Nonlocal)) and \"check\" in node.names:",
    "            return True",
    "        if type(node).__name__ in (\"ExceptHandler\", \"MatchAs\", \"MatchStar\", \"TypeVar\", \"ParamSpec\", \"TypeVarTuple\") and node.name == \"check\":",
    "            return True",
    "    return False",
    "",
    "def _names_check(node):",
    "    # Whether code gives the name check a meaning of its own anywhere, also as a parameter (of a def or a lambda)",
    "    return _binds_check(node) or any(isinstance(inner, _ast.arg) and inner.arg == \"check\" for inner in _ast.walk(node))",
    "",
    "# The scopes in a test that can give check a meaning of their own",
    "_SCOPES = (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.Lambda, _ast.ClassDef, _ast.ListComp, _ast.SetComp, _ast.DictComp, _ast.GeneratorExp)",
    "",
    "# A text in quotes (kept as it is written), or line breaks with the spaces and the comments before them (joined)",
    "_QUOTED_OR_BREAK = _re.compile(r\"\"\"('\\'\\'|\"\\\"\\\")(?:\\\\[\\s\\S]|[\\s\\S])*?\\1|'(?:\\\\.|[^'\\\\\\n])*'|\"(?:\\\\.|[^\"\\\\\\n])*\"|(?:[ \\t]*(?:#[^\\n]*)?\\n\\s*)+\"\"\")",
    "",
    "def _one_line(text):",
    "    # A first argument written over several lines, on one: f(<newline> 3) reads f(3), a +<newline> b reads a + b, and",
    "    # f(x)<newline>[0] reads f(x)[0]. Comments are left out; a text in quotes stays as it is written, also over several lines.",
    "    def join(found):",
    "        if found.group(0)[0] in \"'\\\"\":",
    "            return found.group(0)",
    "        before, after = found.string[found.start() - 1:found.start()], found.string[found.end():found.end() + 1]",
    "        if before in \"([{\" or after in \")]}\":",
    "            return \"\"",
    "        if after in \"[(.\":  # an index, a call or an attribute belongs to what ends the line before (not to a keyword: x in [1, 2])",
    "            word = _re.search(r\"\\w*$\", found.string[:found.start()]).group(0)",
    "            if before in \")]}'\\\"\" or word.isidentifier() and not _keyword.iskeyword(word):",
    "                return \"\"",
    "        return \" \"",
    "    return _QUOTED_OR_BREAK.sub(join, text.strip())",
    "",
    "class _CheckSites(_ast.NodeTransformer):",
    "    # Gives each check(...) call of a test the source text of its first argument, as the teacher wrote it (None when it has none),",
    "    # and whether its check is the shared name: no def, lambda, class or comprehension around the call gives check a meaning of its own.",
    "    def __init__(self, source):",
    "        self.source = source",
    "        self.own = 0  # how many of the scopes around the node give check a meaning of their own",
    "    def visit(self, node):",
    "        own = isinstance(node, _SCOPES) and _names_check(node)",
    "        self.own += own",
    "        try:",
    "            return super().visit(node)",
    "        finally:",
    "            self.own -= own",
    "    def visit_Call(self, node):",
    "        self.generic_visit(node)",
    "        if isinstance(node.func, _ast.Name) and node.func.id == \"check\":",
    "            first = node.args[0] if node.args else next((k.value for k in node.keywords if k.arg == \"value\"), None)",
    "            text = _ast.get_source_segment(self.source, first) if first is not None and not isinstance(first, _ast.Starred) else None",
    "            site = None",
    "            if text:",
    "                atom = isinstance(first, (_ast.Name, _ast.Call, _ast.Attribute, _ast.Subscript))",
    "                site = (_one_line(text), atom)",
    "            shared = _ast.Constant(self.own == 0)",
    "            node.func = _ast.Call(func=_ast.Name(id=_CHECK_AT, ctx=_ast.Load()), args=[node.func, _ast.Constant(site), shared], keywords=[])",
    "        return node",
    "",
    "try:",
    "    import js as _worker_js",
    "except ImportError:",
    "    _worker_js = None",
    "_phase_callback = getattr(_worker_js, \"_ctm_set_execution_phase\", None)",
    "_stream_callback = getattr(_worker_js, \"_ctm_emit_learner\", None)",
    "",
    "def _worker_phase(phase):",
    "    if _phase_callback is not None:",
    "        _phase_callback(phase)",
    "",
    "def _learner_stream(text):",
    "    if _stream_callback is not None:",
    "        _stream_callback(text)",
    "",
    "class _CTMOutputLimit(BaseException):",
    "    pass",
    "",
    "class _BoundedOutput(_io.StringIO):",
    "    def __init__(self):",
    "        super().__init__()",
    "        self._size = 0",
    "        self.streaming = True",
    "    def write(self, text, _len=len):",
    "        size = _len(text.encode(\"utf-8\"))",
    "        if self._size + size > 262144:",
    "            raise _CTMOutputLimit(\"Python output exceeded its capture budget; no result was graded.\")",
    "        self._size += size",
    "        if self.streaming:",
    "            _learner_stream(text)",
    "        return super().write(text)",
    "",
    "class _BoundedPNG(_io.BytesIO):",
    "    def write(self, data):",
    "        if self.tell() + len(data) > 8388608:",
    "            raise _CTMOutputLimit(\"Plot exceeds its encoding budget; no result was graded.\")",
    "        return super().write(data)",
    "",
    "def _plots_begin(images, code):",
    "    plt = _sys.modules.get(\"matplotlib.pyplot\")",
    "    if plt is None:",
    "        try:",
    "            imports = [node for node in _ast.walk(_ast.parse(code)) if isinstance(node, (_ast.Import, _ast.ImportFrom))]",
    "        except SyntaxError:",
    "            return lambda: None",
    "        uses_plots = any((isinstance(node, _ast.ImportFrom) and (node.module or \"\").startswith(\"matplotlib\")) or",
    "                         (isinstance(node, _ast.Import) and any(alias.name.startswith(\"matplotlib\") for alias in node.names)) for node in imports)",
    "        if not uses_plots:",
    "            return lambda: None",
    "        from matplotlib import pyplot as plt",
    "    plt.switch_backend(\"agg\")",
    "    from matplotlib.figure import Figure",
    "    old_show, old_figure_show = plt.show, Figure.show",
    "    def show_figure(fig):",
    "        if not capture.streaming:",
    "            return  # private test plots must not change the verdict",
    "        if len(images) >= 16:",
    "            raise _CTMOutputLimit(\"Too many plots; no result was graded.\")",
    "        sink = _BoundedPNG()",
    "        fig.savefig(sink, format=\"png\", bbox_inches=\"tight\")",
    "        encoded = _b64.b64encode(sink.getvalue()).decode(\"ascii\")",
    "        if sum(map(len, images)) + len(encoded) > 16777216:",
    "            raise _CTMOutputLimit(\"Plot output exceeds its budget; no result was graded.\")",
    "        images.append(encoded)",
    "        plt.close(fig)",
    "    capture = None",
    "    def begin(buffer):",
    "        nonlocal capture",
    "        capture = buffer",
    "    def show(*args, **kwargs):",
    "        for num in list(plt.get_fignums()):",
    "            show_figure(plt.figure(num))",
    "    plt.show = show",
    "    Figure.show = lambda fig, *args, **kwargs: show_figure(fig)",
    "    def restore():",
    "        plt.close(\"all\")",
    "        plt.show, Figure.show = old_show, old_figure_show",
    "    restore.begin = begin",
    "    return restore",
    "",
    "def run(code, tests, messages, options=None):",
    "    # options: {\"check\": False} when the learner writes a function named check (the starter defines one); the tests then call theirs.",
    "    namespace = {}  # as before 0.3: __name__ is not \"__main__\", so main() blocks do not run",
    "    results = {\"student_error\": None, \"stdout\": \"\", \"tests\": []}",
    "    state = None",
    "    if _ctm_guard:",
    "        # A run of learner code: the guard restores more (a ctm-libs without that form has no flag)",
    "        state = _ctm_guard.snapshot(True) if getattr(_ctm_guard, \"LEARNER_SNAPSHOT\", False) else _ctm_guard.snapshot()",
    "    buffer = _BoundedOutput()",
    "    stdout = _sys.stdout",
    "    images = []",
    "    restore_plots = lambda: None",
    "    try:",
    "        restore_plots = _plots_begin(images, code)",
    "        if hasattr(restore_plots, \"begin\"):",
    "            restore_plots.begin(buffer)",
    "        _worker_phase(\"learner\")",
    "        _sys.stdout = buffer",
    "        try:",
    "            exec(compile(code, \"<student>\", \"exec\"), namespace)",
    "        except (Exception, SystemExit):",
    "            results[\"student_error\"] = _traceback.format_exc()",
    "        results[\"stdout\"] = buffer.getvalue()",
    "        buffer.streaming = False",
    "        _worker_phase(\"private\")",
    "        if results[\"student_error\"] is None:",
    "            try:",
    "                tree = _ast.parse(tests)",
    "            except SyntaxError as error:",
    "                results[\"student_error\"] = messages[\"syntax_error\"].format(error)",
    "                tree = None",
    "            # py-exercise's check is given to the tests after the learner's code has run, so a check the learner defined",
    "            # does not grade: the learner's code keeps their own check, and the tests' check(...) calls grade with py-exercise's.",
    "            graded = (options or {}).get(\"check\", True)",
    "            learner = namespace.get(\"check\", _NO_CHECK) if graded else _NO_CHECK",
    "            check, check_at, grading = _checker(messages, learner)",
    "            if graded and learner is _NO_CHECK:",
    "                namespace[\"check\"] = check",
    "            namespace[_CHECK_AT] = check_at",
    "            sites = _CheckSites(tests)",
    "            for statement in (tree.body if tree else []):",
    "                binds = _binds_check(statement)",
    "                before = namespace.get(\"check\", _NO_CHECK)",
    "                # A test that gives the name check no meaning of its own calls the check it starts with wherever it uses the",
    "                # shared name. When that is py-exercise's (or the learner's, which it grades instead), each such check(...)",
    "                # call is graded by py-exercise's check, also after a function of the learner's has given check another",
    "                # value while the test runs (in a loop, in all(...), in a and b). This includes the calls in functions of",
    "                # earlier tests that the test calls.",
    "                grading[0] = graded and not binds and (before is check or (before is learner and learner is not _NO_CHECK))",
    "                statement = _ast.fix_missing_locations(sites.visit(statement))",
    "                single = compile(_ast.Module(body=[statement], type_ignores=[]), \"<test>\", \"exec\")",
    "                try:",
    "                    exec(single, namespace)",
    "                    results[\"tests\"].append({\"passed\": True})",
    "                except AssertionError as error:",
    "                    failure = {\"passed\": False, \"message\": str(error) or messages[\"assertion_failed\"]}",
    "                    if not isinstance(error, _ValueMismatch) and any(mark in str(error) for mark in (\"$\", \"\\\\(\", \"\\\\[\")):",
    "                        failure[\"mathHint\"] = True",
    "                    results[\"tests\"].append(failure)",
    "                except (Exception, SystemExit) as error:",
    "                    results[\"tests\"].append({\"passed\": False, \"message\": messages[\"test_error\"].format(error)})",
    "                finally:",
    "                    # What the learner's functions change while a test runs does not reach the next test's check(...).",
    "                    grading[0] = False",
    "                    namespace[_CHECK_AT] = check_at",
    "                    if not binds:",
    "                        if before is _NO_CHECK:",
    "                            namespace.pop(\"check\", None)",
    "                        else:",
    "                            namespace[\"check\"] = before",
    "    finally:",
    "        _worker_phase(\"private\")",
    "        try:",
    "            restore_plots()",
    "        finally:",
    "            _sys.stdout = stdout",
    "            if state is not None:",
    "                _ctm_guard.restore(state)",
    "    if images:",
    "        results[\"images\"] = images",
    "    return results",
    "",
    "def encode(payload, key):",
    "    key = key.encode(\"utf-8\")",
    "    raw = _json.dumps(payload, ensure_ascii=False).encode(\"utf-8\")",
    "    return _b64.b64encode(bytes(b ^ key[i % len(key)] for i, b in enumerate(raw))).decode(\"ascii\")",
    "",
    "def call(caller):",
    "    # The request arrives as one JSON string in the shared namespace; take it out.",
    "    request = _json.loads(caller.pop(\"_ctm_py_request\"))",
    "    function = {\"violations\": violations, \"run\": run, \"encode\": encode}[request[\"function\"]]",
    "    return _json.dumps(function(*request[\"args\"]))",
  ].join('\n');
  var CALL_PY = '__import__("' + PY_MODULE + '").call(globals())';

  // Calls a function of the exercise worker's private module, installing it first.
  async function pythonCall(py, name, args) {
    var runtime = globalThis.MathExerciseRuntime;
    await runtime.ensureGuard(py);
    await runtime.installModule(py, PY_MODULE, MODULE_PY);
    await py.globals.set('_ctm_py_request', JSON.stringify({ function: name, args: args }));
    return JSON.parse(await py.runPythonAsync(CALL_PY));
  }
  function messages() {
    return {
      forbidden_import: L.msgForbiddenImport, forbidden_function: L.msgForbiddenFunction,
      forbidden_method: L.msgForbiddenMethod, forbidden_keyword: L.msgForbiddenKeyword,
      assertion_failed: L.msgAssertionFailed, test_error: L.msgTestError, syntax_error: L.msgSyntaxError,
      // The sentences of a failed check(...) without a hint; Python fills in {call}, {expected} and {got}.
      check_value: L.msgCheckValue, check_none: L.msgCheckNone, check_shape: L.msgCheckShape,
    };
  }

  // ---------------------------------------------------------------------------
  // Result rendering
  // ---------------------------------------------------------------------------

  function renderViolations(area, violations) {
    var items = violations.map(function (v) {
      return '<li>' + escapeHtml(v) + '</li>';
    }).join('');
    area.innerHTML =
      '<div class="py-exercise-violations">' +
      '<strong>' + L.violationsHeader + '</strong>' +
      '<ul class="py-exercise-violation-list">' + items + '</ul>' +
      '</div>';
  }

  // What a screen reader says: the text without its leading symbol (a check
  // mark or a cross), tags and entities, on one line, and without a colon at the end.
  function spokenText(text) {
    var holder = document.createElement('div');
    holder.innerHTML = String(text || '');
    return holder.textContent.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*[:：]\s*$/, '').trim();
  }
  // The short result of a check: "All 3 tests passed", "1 of 3 tests passed",
  // or the error header when the learner's code raised an error.
  function resultSummary(data) {
    if (data.student_error) return L.errorHeader;
    var tests = data.tests || [];
    var passed = tests.filter(function (t) { return t.passed; }).length;
    // No tests: the same line as on the screen (renderResult shows "0 of 0 tests passed").
    return tests.length && passed === tests.length ? L.allPassed(tests.length) : L.someFailed(passed, tests.length);
  }

  function renderResult(area, data, label, showHints) {
    var html = '';

    if (data.student_error) {
      area.innerHTML =
        '<div class="py-exercise-error">' +
        '<strong>' + L.errorHeader + '</strong>' +
        '<pre>' + escapeHtml(data.student_error) + '</pre>' +
        '</div>';
      return;
    }

    if (data.stdout && data.stdout.trim()) {
      html +=
        '<div class="py-exercise-stdout">' +
        '<span class="py-exercise-stdout-label">' + L.stdoutLabel + '</span>' +
        '<pre>' + escapeHtml(data.stdout) + '</pre>' +
        '</div>';
    }

    var tests   = data.tests || [];
    var passed  = tests.filter(function (t) { return t.passed; }).length;
    var total   = tests.length;
    var allPass = total > 0 && passed === total;

    // Store result for submission export
    if (label && total > 0) {
      exerciseResults[label] = {
        label:  label,
        passed: passed,
        total:  total,
        tests:  tests.map(function (t) { return t.passed; }),
      };
    }

    html += '<div class="py-exercise-summary">';
    if (allPass) {
      html += '<div class="py-exercise-all-passed">' + L.allPassed(total) + '</div>';
    } else {
      html += '<div class="py-exercise-some-failed">' + L.someFailed(passed, total) + '</div>';
    }

    function hintHtml(test) {
      if (!test.mathHint) return escapeHtml(test.message);
      const parts = test.message.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g);
      return parts.map(function (part, index) {
        if (!(index % 2)) return escapeHtml(part);
        const width = part.startsWith('$') && !part.startsWith('$$') ? 1 : 2;
        const display = part.startsWith('$$') || part.startsWith('\\[');
        return '<span class="py-hint-math tex2jax_ignore mathjax_ignore" data-display="' + display +
          '">' + escapeHtml(part.slice(width, -width)) + '</span>';
      }).join('');
    }

    if (total > 1) {
      html += '<ul class="py-exercise-test-list">';
      tests.forEach(function (t, i) {
        if (t.passed) {
          html += '<li class="py-test-pass">✓ Test ' + (i + 1) + '</li>';
        } else {
          html +=
            '<li class="py-test-fail">✗ Test ' + (i + 1) +
            (showHints !== false && t.message ? ': ' + hintHtml(t) : '') +
            '</li>';
        }
      });
      html += '</ul>';
    } else if (!allPass && showHints !== false && tests[0] && tests[0].message) {
      html += '<div class="py-exercise-hint">' + hintHtml(tests[0]) + '</div>';
    }

    html += '</div>';
    area.innerHTML = html;
    if (window.CTMAssets?.typeset) {
      const formulas = area.querySelectorAll('.py-hint-math');
      for (const node of formulas) node.dataset.tex = node.textContent;
      window.CTMAssets.typeset(formulas).catch(error => console.warn(error));
    }
  }

  // ---------------------------------------------------------------------------
  // Exercise cell setup
  // ---------------------------------------------------------------------------

  // The per-test results saved with a check are used only when they are a list of true/false values
  // that agree with the saved score (a record from an older page has none). A record that someone edits by hand
  // can still pass this: the page cannot know the number of tests without running Python, and the submission
  // key is in the page anyway, so an export is a self-check, not evidence (see "What learner code can change").
  function validSavedChecks(saved, last) {
    if (!Array.isArray(saved) || saved.length === 0 || !saved.every(function (t) { return typeof t === 'boolean'; })) return false;
    var passed = saved.filter(Boolean).length;
    return typeof last.score === 'number' && Math.abs(passed / saved.length - last.score) < 1e-9 &&
      last.status === (passed === saved.length ? 'correct' : passed ? 'partial' : 'wrong');
  }

  // py-exercise alone knows its old key format. The shared store decides
  // whether migration is enabled and commits the new record before removal.
  function legacyCode(label, starterCode) {
    function paths() {
      var current = window.location.pathname, alternatives = [current];
      function add(value) { if (alternatives.indexOf(value) < 0) alternatives.push(value); }
      var base = current.replace(/\.html$/, '');
      if (/\/$/.test(base)) base += 'index';
      if (/\/index$/.test(base)) {
        add(base + '.html'); add(base); add(base.slice(0, -5));
      } else {
        add(base + '.html'); add(base);
      }
      return alternatives;
    }
    return {
      read: function () {
        var candidates = paths().map(function (page) { return 'pyex|' + page + '|' + label; });
        var code = null, found = [];
        candidates.forEach(function (key) {
          var value = window.localStorage.getItem(key);
          if (value !== null) { found.push(key); if (code === null) code = value; }
        });
        return code === null ? null : {inputs: code === starterCode ? null : {code: code}, keys: found};
      },
      remove: function (candidate) {
        candidate.keys.forEach(function (key) { window.localStorage.removeItem(key); });
      }
    };
  }

  function setupExercise(exerciseData) {
    var container = document.getElementById('py-exercise-' + exerciseData.id);
    if (!container) return;

    container.innerHTML = '';

    var starterCode       = exerciseData.starter           || '';
    var testsCode         = exerciseData.tests             || '';
    var forbiddenImports  = exerciseData.forbiddenImports  || [];
    var forbiddenKeywords = exerciseData.forbiddenKeywords || [];
    var label             = exerciseData.label;
    var showHints         = exerciseData.showTestHints !== false;
    // caption is metadata only (used in downloadAll JSON), not rendered visually


    // Monaco editor container
    var editorContainer = document.createElement('div');
    editorContainer.className = 'py-exercise-editor';
    container.appendChild(editorContainer);

    // Button bar
    var buttonBar = document.createElement('div');
    buttonBar.className = 'py-exercise-buttons';

    var checkBtn = document.createElement('button');
    checkBtn.className = 'btn btn-primary py-exercise-check';
    checkBtn.innerHTML = L.btnCheck;
    checkBtn.type = 'button';
    checkBtn.title = L.btnCheckTitle;

    var resetBtn = document.createElement('button');
    resetBtn.className = 'btn btn-light py-exercise-reset';
    resetBtn.innerHTML = L.btnReset;
    resetBtn.type = 'button';
    resetBtn.title = L.btnResetTitle;

    var copyBtn = document.createElement('button');
    copyBtn.className = 'btn btn-light py-exercise-copy';
    copyBtn.type = 'button';
    copyBtn.textContent = StoreText.copyAnswer;
    copyBtn.setAttribute('aria-label', StoreText.copyAnswerLabel(label));
    copyBtn.disabled = true;
    copyBtn.onclick = async function () {
      if (!editor) return;
      await CTMCopy.text(editor.getValue(), {label: StoreText.copyAnswerLabel(label)});
    };

    buttonBar.appendChild(checkBtn);
    buttonBar.appendChild(resetBtn);
    buttonBar.appendChild(copyBtn);
    container.appendChild(buttonBar);

    // The short result of a check ("All 3 tests passed") goes to a polite live
    // region, once per check. The detailed result below is not a live region:
    // it is rewritten while the check runs (and streams the program's output).
    var statusArea = document.createElement('div');
    statusArea.className = 'py-exercise-status';
    statusArea.setAttribute('role', 'status');
    statusArea.setAttribute('aria-live', 'polite');
    statusArea.setAttribute('aria-atomic', 'true');
    container.appendChild(statusArea);
    function announce(text) { statusArea.textContent = spokenText(text); }

    var resultArea = document.createElement('div');
    resultArea.className = 'py-exercise-result';
    container.appendChild(resultArea);

    var editor;
    var storeHandle = null;
    var savedOffer = null;
    var writingEditor = false;
    var editRevision = 0;
    var activeAttempt = null;
    var assessment = null;
    var feedbackAdapter = null;
    function clearFeedback() {
      assessment = null;
      if (feedbackAdapter) feedbackAdapter.invalidate();
    }
    var editorReadyResolve, editorReadyReject;
    var editorReady = new Promise(function (resolve, reject) { editorReadyResolve = resolve; editorReadyReject = reject; });
    function editorFailed(error) {
      var message = document.createElement('div');
      message.className = 'py-exercise-error';
      message.textContent = assetMessage('editorUnavailable');
      editorContainer.replaceChildren(message);
      checkBtn.disabled = true;
      resetBtn.disabled = true;
      copyBtn.disabled = true;
      editorReadyReject(error);
    }
    require(['vs/editor/editor.main'], function () {
      try {
      globalThis.MathExerciseRuntime.prepareMonacoClipboard();
      editor = monaco.editor.create(editorContainer, {
        value: starterCode,
        ariaLabel: L.inputLabel + ' (' + label + ')',
        language: 'python',
        theme: monacoTheme(),
        automaticLayout: false,
        scrollBeyondLastLine: false,
        minimap: { enabled: false },
        fontSize: 14,
        renderLineHighlight: 'none',
        hideCursorInOverviewRuler: true,
      });

      watchMonacoTheme();

      // Store reference so downloadAll() can read the current code later
      exerciseEditors[label] = editor;
      copyBtn.disabled = false;

      if (submissionConfig.feedback) {
        feedbackAdapter = window.PyExerciseFeedback.attach({
          container: container, buttonBar: buttonBar, label: label,
          uiLanguage: submissionConfig.lang || 'en',
          feedbackLanguage: exerciseData.feedbackLanguage || submissionConfig.lang || 'en',
          learnerLevel: exerciseData.learnerLevel || '', task: exerciseData.task, feedbackContext: exerciseData.feedbackContext, policySelection: exerciseData.policySelection,
          forbiddenImports: forbiddenImports, forbiddenKeywords: forbiddenKeywords,
          getCode: function () { return editor.getValue(); },
          getAssessment: function () { return assessment; }
        });
      }

      window.CTMLayout.fitEditor(editor, editorContainer, {minHeight: 80});

      // Monaco fires a change for setValue too. Restore and reset must not
      // create a fresh save or make an in-flight check current again.
      function setCode(code) {
        // A page or course reset can replace the editor while its check
        // owns the Python queue, even when this cell's Reset is disabled.
        if (activeAttempt) stopAttempt(activeAttempt);
        writingEditor = true;
        try { editor.setValue(code); } finally { writingEditor = false; }
        editRevision++;
      }
      function forgetSaved() {
        if (savedOffer) { savedOffer.remove(); savedOffer = null; }
        container.querySelectorAll('.py-exercise-saved-result').forEach(function (node) { node.remove(); });
      }
      function clearCode() {
        forgetSaved();
        clearFeedback();
        feedbackAdapter?.reset();
        setCode(starterCode);
        delete exerciseResults[label];
        resultArea.innerHTML = ''; announce('');
      }
      if (globalThis.CTMStore) {
        storeHandle = CTMStore.register({
          component: 'py-exercise', id: exerciseData.storeId || label,
          element: container, source: exerciseData.source || '', save: exerciseData.save !== false,
          // The per-test result of the last check is saved with the code it was made for; an edit drops
          // it from exerciseResults (and from the next save), so a saved result always matches its code.
          read: function () {
            var code = editor.getValue();
            var checked = exerciseResults[label];
            // A learner can check the starter as written. The source revision
            // identifies that code, so only its test results need saving.
            if (code === starterCode) return checked ? {starter: true, checked: checked.tests.slice()} : null;
            return checked ? {code: code, checked: checked.tests.slice()} : {code: code};
          },
          write: function (inputs, meta) {
            if (inputs && typeof inputs.code === 'string') setCode(inputs.code);
            clearFeedback();
            delete exerciseResults[label];
            resultArea.innerHTML = ''; announce('');
          },
          forget: forgetSaved,
          clear: clearCode,
          legacy: [legacyCode(exerciseData.storeId || label, starterCode)],
          exportItem: function () {
            var code = editor.getValue();
            var parts = [{kind: 'code', label: label, text: code}];
            if (assessment && assessment.code === code && assessment.result.stdout) {
              parts.push({kind: 'output', label: label, text: assessment.result.stdout});
            }
            return {title: exerciseData.caption || label, parts: parts};
          }
        });
        var restored = storeHandle.restore();
        if (restored && restored.record) {
          if ((restored.state === 'changed' || restored.state === 'withdrawn') && typeof restored.record.inputs.code === 'string') {
            savedOffer = document.createElement('details');
            savedOffer.className = 'py-exercise-saved-outdated';
            var summary = document.createElement('summary');
            summary.textContent = StoreText.sourceChanged + ' ' + StoreText.showSaved;
            var oldCode = document.createElement('pre');
            oldCode.textContent = restored.record.inputs && restored.record.inputs.code || '';
            savedOffer.appendChild(summary); savedOffer.appendChild(oldCode);
            container.appendChild(savedOffer);
          }
          var last = restored.record.result;
          // Export and download count the saved check while the saved code is the code that was checked
          // (state 'restored': the exercise and its rules are unchanged; the editor was just filled with that code).
          var saved = restored.record.inputs && restored.record.inputs.checked;
          if (last && !restored.outdated && restored.state === 'restored' && validSavedChecks(saved, last)) {
            exerciseResults[label] = {
              label:  label,
              passed: saved.filter(Boolean).length,
              total:  saved.length,
              tests:  saved.slice(),
            };
          }
          if (last) {
            var previousResult = document.createElement('div');
            previousResult.className = 'py-exercise-saved-result';
            previousResult.style.opacity = '0.65';
            var statusText = {correct: StoreText.statusCorrect, partial: StoreText.statusPartial,
              wrong: StoreText.statusWrong, invalid: StoreText.statusInvalid}[last.status] || last.status;
            var locale = submissionConfig.lang || 'en';
            var date = last.at ? new Date(last.at).toLocaleDateString(locale === 'nn' ? ['nn', 'nb'] : locale) : '';
            previousResult.textContent = StoreText.lastChecked(date, statusText,
              typeof last.score === 'number' ? Math.round(last.score * 100) : 0) +
              (restored.outdated ? ' — ' + StoreText.outdated : '');
            resultArea.appendChild(previousResult);
          }
        }
      }
      editor.onDidChangeModelContent(function () {
        if (writingEditor) return;
        editRevision++;
        // An edited submission is no longer current. End its worker rather
        // than leaving it running without its Stop control.
        if (activeAttempt) stopAttempt(activeAttempt);
        // While the learner edits, prepare an unused worker for this exercise.
        preloadPython(exerciseData.id);
        clearFeedback();
        delete exerciseResults[label];
        resultArea.innerHTML = ''; announce('');
        if (storeHandle) storeHandle.changed();
      });

      // addCommand registers a global keybinding (the last registration wins),
      // so bind Shift+Enter to this exercise whenever its editor gains focus.
      // The context key keeps it out of other Monaco editors on the page.
      var keyContext = typeof editor.createContextKey === 'function'
        ? (editor.createContextKey('pyExerciseEditor', true), 'pyExerciseEditor') : undefined;
      var bindCheckKey = function () {
        // Shift+Enter, and Ctrl+Enter or Cmd+Enter as in the other components:
        // bindings of the same function, one press runs one check.
        editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, runCheck, keyContext);
        // CtrlCmd is Ctrl on Windows and Linux and Cmd on a Mac; WinCtrl is the
        // other one (Meta on Windows and Linux, Ctrl on a Mac). Both, so Ctrl and
        // Cmd work on every platform, as aria-keyshortcuts says.
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, runCheck, keyContext);
        if (monaco.KeyMod.WinCtrl) editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.Enter, runCheck, keyContext);
      };
      try {
        var typing = editor.getDomNode && editor.getDomNode() && editor.getDomNode().querySelector('textarea');
        if (typing) typing.setAttribute('aria-keyshortcuts', 'Shift+Enter Control+Enter Meta+Enter');
      } catch (e) { /* the label is a help only */ }
      editor.onDidFocusEditorText(bindCheckKey);
      bindCheckKey();
      editorReadyResolve();
      } catch (error) { editorFailed(error); }
    }, editorFailed);

    var running = false;
    async function runCheck(event) {
      // Shift+Enter bypasses the disabled button; never queue duplicates.
      if (!editor || running) return;
      running = true;
      feedbackAdapter?.reset('run');
      clearFeedback();

      announce('');
      resultArea.innerHTML = '<div class="py-exercise-running">' + L.running + '</div>';
      // Stop belongs to this check only; it never restarts a notebook.
      // `py-exercise: stop-after:` / `ctm-assessment: stop-after:` (default 20 s).
      var runtime = globalThis.MathExerciseRuntime;
      var attempt = activeAttempt = {stopped: false, py: null, packages: exercisePackages(exerciseData.id)}, cancelSlow = function () {};
      // Remember keyboard activation before disabling Check drops focus. Editor shortcuts keep their own focus.
      var restoreFocus = event?.detail === 0 && document.activeElement === checkBtn;
      checkBtn.disabled = true;
      resetBtn.disabled = true;

      var studentCode = editor.getValue();
      var checkedRevision = editRevision;

      try {
        // The clock starts once Python and the packages are loaded: on a slow
        // network the first load alone can take longer than stop-after.
        var startSlow = function (ms, waiting) {
          cancelSlow();
          var timer = setTimeout(function () {
            var note = resultArea.querySelector('.py-exercise-running');
            if (!note) return;
            if (!waiting) note.textContent = (ms ? L.slowLoad || L.slowCheck : L.slowCheck) + ' ';   // ms: the load limit
            var stopBtn = document.createElement('button');
            stopBtn.type = 'button';
            stopBtn.className = 'btn btn-sm btn-outline-danger py-exercise-stop';
            stopBtn.textContent = L.stop;
            stopBtn.addEventListener('click', function () {
              restoreFocus = document.activeElement === stopBtn;
              stopBtn.disabled = true;
              stopAttempt(attempt);
            });
            note.appendChild(stopBtn);
          }, waiting ? 0 : Math.min(ms || window.__pyExerciseSlowCheckMs ||
            (Number(submissionConfig.stopAfter) > 0 ? Number(submissionConfig.stopAfter) * 1000 : 20000), 2147483647));
          cancelSlow = function () { clearTimeout(timer); };
        };
        var used = null;
        var stream = null;
        var handlers = {
          onStream: function (text) {
            if (checkedRevision !== editRevision) return;
            if (!stream) { stream = document.createElement('pre'); stream.className = 'py-exercise-stream'; resultArea.appendChild(stream); }
            stream.appendChild(document.createTextNode(text));
          },
          onInputRequired: function (prompt) {
            var form = document.createElement('form'), input = document.createElement('input');
            var label = document.createElement('label'), submit = document.createElement('button');
            label.textContent = prompt; label.appendChild(input);
            input.setAttribute('aria-label', prompt || L.inputLabel);
            submit.type = 'submit'; submit.textContent = L.submitInput;
            form.append(label, submit); resultArea.appendChild(form); input.focus();
            form.onsubmit = function (event) {
              event.preventDefault();
              try { used.provideInput(input.value); form.remove(); }
              catch (error) { input.setCustomValidity(L.inputTooLong); input.reportValidity(); }
            };
            input.oninput = function () { input.setCustomValidity(''); };
          }
        };
        // A queued attempt owns no worker. Let the learner withdraw it
        // without waiting for the preceding exercise or the load timeout.
        if (queued) {
          startSlow(null, true);
          attempt.onDequeue = function () {
            resultArea.querySelector('.py-exercise-stop')?.remove();
            startSlow(runtime.loadTimeout);
          };
        } else startSlow(runtime.loadTimeout);
        var outcome = await pythonTransaction(async function (py) {
          used = py;
          if (forbiddenImports.length > 0 || forbiddenKeywords.length > 0) {
            var violations = await pythonCall(py, 'violations', [studentCode, forbiddenImports, forbiddenKeywords, messages()]);
            if (violations.length > 0) return { violations: violations };
          }
          // The build scans quoted dynamic imports too, while Pyodide's
          // import scan only sees import statements. Force this exercise's
          // declared imports before code runs, even on a cold worker.
          if (attempt.packages.length) await py.loadPackage(attempt.packages);
          await py.loadPackagesFromImports(studentCode);
          await py.loadPackagesFromImports(testsCode);
          startSlow();
          // A learner who is asked to write a function named check keeps it: the tests then call theirs.
          return { data: await pythonCall(py, 'run', [studentCode, testsCode, messages(), {check: !exerciseData.learnerCheck}]) };
        }, handlers, attempt);
        if (attempt.stopped) throw new Error('Python operation was cancelled.');
        if (outcome.violations) {
          if (checkedRevision !== editRevision) return;
          renderViolations(resultArea, outcome.violations);
          announce(L.violationsHeader);
          if (storeHandle) storeHandle.result({status: 'invalid', score: 0});
          if (editor.getValue() === studentCode) assessment = {code: studentCode, result: {status: 'blocked by assignment restrictions'}};
          return;
        }
        var data = outcome.data;
        if (checkedRevision !== editRevision) return;
        renderResult(resultArea, data, label, showHints);
        announce(resultSummary(data));
        (data.images || []).forEach(function (image) {
          var img = document.createElement('img'); img.src = 'data:image/png;base64,' + image;
          img.alt = L.plotLabel; img.style.maxWidth = '100%'; resultArea.appendChild(img);
        });
        if (storeHandle) {
          var total = (data.tests || []).length;
          var passed = (data.tests || []).filter(function (test) { return test.passed; }).length;
          storeHandle.result({status: data.student_error || !total ? 'invalid' :
            passed === total ? 'correct' : passed ? 'partial' : 'wrong',
            score: total ? passed / total : 0});
        }
        if (editor.getValue() === studentCode) assessment = {code: studentCode, result: {
          status: data.student_error ? 'learner code raised an error' : 'checked',
          passed: (data.tests || []).filter(function (t) { return t.passed; }).length,
          total: (data.tests || []).length,
          stdout: data.stdout || ''
        }};

      } catch (err) {
        if (checkedRevision !== editRevision) return;
        resultArea.innerHTML = attempt.stopped
          ? '<div class="py-exercise-error">' + escapeHtml(L.stopped) + '</div>'
          : err && err.code === 'input-unavailable'
          ? '<div class="py-exercise-error">' + escapeHtml(L.inputUnavailable) + '</div>'
          : runtimeUnavailable(err)
          ? '<div class="py-exercise-error">' + escapeHtml(assetMessage('pythonUnavailable')) + '</div>'
          : '<div class="py-exercise-error">' +
            '<strong>' + L.unexpectedError + '</strong>' +
            '<pre>' + escapeHtml(String(err)) + '</pre>' +
            '</div>';
        var failure = resultArea.querySelector('.py-exercise-error');
        announce(failure && failure.firstElementChild && failure.firstElementChild.tagName === 'STRONG'
          ? failure.firstElementChild.textContent : failure ? failure.textContent : '');
      } finally {
        cancelSlow();
        activeAttempt = null;
        running = false;
        checkBtn.disabled = false;
        if (restoreFocus && document.activeElement === document.body) checkBtn.focus({preventScroll: true});
        resetBtn.disabled = false;
      }
    }

    checkBtn.onclick = runCheck;
    resetBtn.onclick = function () {
      if (storeHandle) storeHandle.clear();
      else {
        clearFeedback();
        feedbackAdapter?.reset();
        if (editor) {
          writingEditor = true;
          try { editor.setValue(starterCode); } finally { writingEditor = false; }
          editRevision++;
        }
        delete exerciseResults[label];
        resultArea.innerHTML = ''; announce('');
      }
    };
    return editorReady;
  }

  // ---------------------------------------------------------------------------
  // Submission UI
  // ---------------------------------------------------------------------------

  function buildSubmissionHeader() {
    var wrap = document.createElement('div');
    wrap.className = 'py-submission-header';
    wrap.innerHTML =
      '<div class="py-submission-header-inner">' +
        '<h5 class="py-submission-title">' + L.submissionTitle + '</h5>' +
        '<div class="py-submission-fields">' +
          '<div class="py-submission-field">' +
            '<label for="py-submission-student-id">' + L.studentIdLabel + '</label>' +
            '<input type="text" id="py-submission-student-id" ' +
                   'placeholder="' + escapeHtml(L.studentIdPlaceholder) + '" autocomplete="off">' +
          '</div>' +
          '<div class="py-submission-field">' +
            '<label for="py-submission-quiz-id">' + L.quizIdLabel + '</label>' +
            '<input type="text" id="py-submission-quiz-id" ' +
                   'placeholder="' + escapeHtml(L.quizIdPlaceholder) + '" autocomplete="off">' +
          '</div>' +
        '</div>' +
      '</div>';
    return wrap;
  }

  function buildSubmissionFooter() {
    var wrap = document.createElement('div');
    wrap.className = 'py-submission-footer';

    var btn = document.createElement('button');
    btn.className = 'btn btn-success py-submission-export-btn';
    btn.innerHTML = L.exportBtn;
    btn.type = 'button';
    btn.onclick = exportResults;

    var msg = document.createElement('div');
    msg.className = 'py-submission-msg';
    msg.id = 'py-submission-msg';

    var outWrap = document.createElement('div');
    outWrap.className = 'py-submission-output-wrap';
    outWrap.id = 'py-submission-output-wrap';
    outWrap.style.display = 'none';

    var outLabelRow = document.createElement('div');
    outLabelRow.className = 'py-submission-output-labelrow';

    var outLabel = document.createElement('span');
    outLabel.className = 'py-submission-output-label';
    outLabel.textContent = L.outputLabel;

    var copyBtn = document.createElement('button');
    copyBtn.className = 'btn btn-light btn-sm py-submission-copy-btn';
    copyBtn.id = 'py-submission-copy-btn';
    copyBtn.type = 'button';
    copyBtn.innerHTML = L.copyBtn;
    copyBtn.onclick = function () {
      var text = (document.getElementById('py-submission-output') || {}).value || '';
      if (!text) return;
      navigator.clipboard.writeText(text).then(function () {
        copyBtn.innerHTML = L.copyOk;
        copyBtn.classList.add('py-submission-copy-ok');
        setTimeout(function () {
          copyBtn.innerHTML = L.copyBtn;
          copyBtn.classList.remove('py-submission-copy-ok');
        }, 2000);
      });
    };

    outLabelRow.appendChild(outLabel);
    outLabelRow.appendChild(copyBtn);

    var textarea = document.createElement('textarea');
    textarea.className = 'py-submission-output';
    textarea.id = 'py-submission-output';
    textarea.readOnly = true;
    textarea.rows = 4;
    textarea.onclick = function () { this.select(); };

    outWrap.appendChild(outLabelRow);
    outWrap.appendChild(textarea);

    wrap.appendChild(btn);
    wrap.appendChild(msg);
    wrap.appendChild(outWrap);
    return wrap;
  }

  async function exportResults() {
    var studentId = (document.getElementById('py-submission-student-id') || {}).value;
    var quizId    = (document.getElementById('py-submission-quiz-id')    || {}).value;

    studentId = (studentId || '').trim();
    quizId    = (quizId    || '').trim();

    var msgEl     = document.getElementById('py-submission-msg');
    var outWrap   = document.getElementById('py-submission-output-wrap');
    var outArea   = document.getElementById('py-submission-output');

    if (!studentId || !quizId) {
      if (msgEl) {
        msgEl.innerHTML =
          '<div class="py-submission-error">' + escapeHtml(L.validationError) + '</div>';
      }
      if (outWrap) outWrap.style.display = 'none';
      return;
    }
    if (msgEl) msgEl.innerHTML = '';

    // Collect results for every registered exercise (unattempted → 0/total)
    var allResults = (window.__pyExercises || []).map(function (ex) {
      return exerciseResults[ex.label] || {
        label:  ex.label,
        passed: 0,
        total:  0,        // 0 = not attempted
        tests:  [],
      };
    });

    var payload = {
      v:       1,
      sid:     studentId,
      qid:     quizId,
      ts:      new Date().toISOString(),
      results: allResults,
    };

    try {
      var encoded = await pythonTransaction(async function (py) {
        return pythonCall(py, 'encode', [payload, submissionConfig.submissionKey || 'py-exercise']);
      });

      if (outArea)  outArea.value = encoded;
      if (outWrap)  outWrap.style.display = '';
      if (msgEl)    msgEl.innerHTML = '';

    } catch (err) {
      if (msgEl) {
        msgEl.innerHTML =
          '<div class="py-submission-error">' +
          (runtimeUnavailable(err) ? escapeHtml(assetMessage('pythonUnavailable')) : escapeHtml(L.encodingError) + escapeHtml(String(err))) +
          '</div>';
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Download (personal documentation)
  // ---------------------------------------------------------------------------

  function downloadAll() {
    var exercises = (window.__pyExercises || []).map(function (ex) {
      var editor = exerciseEditors[ex.label];
      var result = exerciseResults[ex.label] || null;
      return {
        label:   ex.label,
        caption: ex.caption || null,
        code:    editor ? editor.getValue() : ex.starter,
        result:  result,
      };
    });

    var data = {
      exported_at: new Date().toISOString(),
      exercises:   exercises,
    };

    var json = JSON.stringify(data, null, 2);
    var blob = new Blob([json], { type: 'application/json' });
    var url  = URL.createObjectURL(blob);
    var a    = document.createElement('a');
    a.href     = url;
    a.download = L.downloadFilename + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function buildDownloadSection() {
    var wrap = document.createElement('div');
    wrap.className = 'py-download-section';

    var btn = document.createElement('button');
    btn.className = 'btn btn-outline-secondary py-download-btn';
    btn.innerHTML = L.downloadBtn;
    btn.type = 'button';
    btn.title = L.downloadBtnTitle;
    btn.onclick = downloadAll;

    var hint = document.createElement('span');
    hint.className = 'py-download-hint';
    hint.textContent = L.downloadHint;

    wrap.appendChild(btn);
    wrap.appendChild(hint);
    return wrap;
  }

  function initDownload() {
    var cells = document.querySelectorAll('.py-exercise-cell');
    if (cells.length === 0) return;

    // If a submission footer exists, append the download section to it (with separator).
    // Otherwise create a standalone footer after the last exercise cell.
    var subFooter = document.querySelector('.py-submission-footer');
    if (subFooter) {
      var sep = document.createElement('hr');
      sep.className = 'py-footer-sep';
      subFooter.appendChild(sep);
      subFooter.appendChild(buildDownloadSection());
    } else {
      var footer = document.createElement('div');
      footer.className = 'py-download-footer';
      footer.appendChild(buildDownloadSection());
      var lastCell = cells[cells.length - 1];
      lastCell.parentNode.insertBefore(footer, lastCell.nextSibling);
    }
  }

  function initSubmission() {
    if (!submissionConfig.submission) return;

    var cells = document.querySelectorAll('.py-exercise-cell');
    if (cells.length === 0) return;

    // Header before the first exercise cell
    var header = buildSubmissionHeader();
    cells[0].parentNode.insertBefore(header, cells[0]);

    // Footer after the last exercise cell
    var lastCell = cells[cells.length - 1];
    var footer = buildSubmissionFooter();
    lastCell.parentNode.insertBefore(footer, lastCell.nextSibling);
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  var initialUI = new Promise(function (resolve) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resolve, {once: true});
    else resolve();
  }).then(async function () {
    // Editors appear as soon as Monaco is ready; Python loads in the
    // background and the first Check waits for it (and reports a failure).
    // Later exercises can require large packages that this learner
    // may never use. Check always loads the selected exercise's imports.
    var first = (window.__pyExercises || [])[0];
    if (first) preloadPython(first.id);
    var monaco = ensureMonaco();
    var ready = null;
    function setUpExercises() {
      if (ready) return ready;
      ready = Promise.all((window.__pyExercises || []).map(setupExercise));
      initSubmission();
      initDownload();
      return ready;
    }
    try {
      await withTimeout(monaco, 60000, 'Timed out loading the Monaco editor');
    } catch (error) {
      console.warn('py-exercise: the code editor could not be loaded:', error);
      (window.__pyExercises || []).forEach(function (exercise) {
        var container = document.getElementById('py-exercise-' + exercise.id);
        if (!container) return;
        var message = document.createElement('div');
        message.className = 'py-exercise-error';
        message.textContent = assetMessage('editorUnavailable');
        container.replaceChildren(message);
      });
      // On a slow connection the editor may still arrive; it then replaces the messages.
      monaco.then(setUpExercises, function () {}).catch(function (lateError) {
        console.error('py-exercise: late editor initialization failed:', lateError);
      });
      throw error;
    }
    await setUpExercises();
  });
  globalThis.MathExerciseRuntime.trackInitialUI(initialUI);

})();
