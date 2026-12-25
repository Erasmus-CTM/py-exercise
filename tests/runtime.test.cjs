// Browser-runtime regressions for py-exercise.js, run in jsdom against a fake
// private Python worker (no CDN): queued checks, independent notebook state,
// correct worker disposal, and an unreachable editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const { LOCALE, RUNTIME, sources } = require('./helpers/ctm-libs.cjs');

// As the page loads them: ctm-libs' runtime and catalogue, then the exercise script.
const componentSource = fs.readFileSync(path.join(__dirname, '../_extensions/py-exercise/py-exercise.js'), 'utf8');
const sharedSource = sources(['assets.js', 'ui/ctm-layout.js', ...RUNTIME, ...LOCALE, 'locales/ui.js']).join('\n');
const source = sharedSource + '\n' + componentSource;
const assetTable = JSON.parse(fs.readFileSync(path.join(require('./helpers/ctm-libs.cjs').ctmLibs, 'assets.json'), 'utf8'));
const runtimeURL = sources(RUNTIME)[0].match(/var indexURL = '([^']+)'/)[1];
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

// One namespace per fake worker, like Pyodide's globals. The private module
// is installed per interpreter. Evaluation reads the namespace when it
// runs, after an asynchronous hop.
function fakeInterpreter({ noTests = false, hint = null } = {}) {
  const globals = new Map();
  const modules = new Set();
  const self = {
    globals: { set: (name, value) => { globals.set(name, value); } },
    toPy: value => value,
    loadPackagesFromImports: async () => {},
    modules,
    terminate() {},
    runPythonAsync: async code => {
      if (code.includes('ModuleType(')) { modules.add(code.match(/ModuleType\("([^"]+)"\)/)[1]); return undefined; }
      await tick(5);
      if (!modules.has('_ctm_py_exercise')) throw new Error("ModuleNotFoundError: No module named '_ctm_py_exercise'");
      const request = JSON.parse(globals.get('_ctm_py_request')); globals.delete('_ctm_py_request');
      if (request.function === 'violations') return '[]';
      if (request.function === 'encode') { self.encoded.push(request.args[0]); return JSON.stringify('encoded'); }
      self.runs++;
      const [student, tests] = request.args;
      const passed = student.includes('return a + b') && tests.includes('add(');
      return JSON.stringify({ stdout: '', student_error: null, tests: noTests ? [] : [hint || { passed, message: tests }] });
    },
    runs: 0,
    encoded: [],
  };
  return self;
}

function page(exercises, { monaco = true, monacoDelay = 0, editorDelay = monacoDelay, assetMode = 'cdn', pageURL = 'https://example.org/p.html', editorError = null, secondRequireError = null } = {}) {
  const cells = exercises.map(e => '<div class="py-exercise-cell" id="py-exercise-' + e.id + '"></div>').join('');
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + cells + '</body></html>', { url: pageURL, runScripts: 'outside-only' });
  const w = dom.window;
  w.CTM_ASSETS = {v: 1, mode: assetMode, bases: Object.fromEntries(Object.entries(assetTable.assets).map(([name,entry]) =>
    [name, assetMode === 'local' ? '../_ctm-assets/' + entry.local.replaceAll('{version}',entry.version) :
      entry.cdn.replaceAll('{version}',entry.version)]))};
  w.CTM_ASSETS.bases.pyodide = assetMode === 'local' ?
    '../_ctm-assets/pyodide/' + runtimeURL.match(/\/v([^/]+)\/full\//)[1] + '/' : runtimeURL;
  w.__pyExerciseConfig = { submission: false, lang: 'en' };
  w.__pyExercises = exercises;
  // UI-only cases can reuse the fake object to count actions. Worker-lifecycle
  // cases below supply a factory that returns a different fake on every start.
  w.CTMWorker = {start: options => {
    assert.equal(options.publish, false);
    assert.equal(options.page, false);
    return w.exerciseWorker || Promise.resolve(fakeInterpreter());
  }};
  let requireCalls = 0;
  w.require = (deps, ok, fail) => { if(typeof deps==='string')return {}; const call=++requireCalls; return setTimeout(() => {
    if(secondRequireError && call>1) fail(secondRequireError);
    else if(monaco) ok(); else fail(new Error('offline'));
  }, call > 1 ? editorDelay : monacoDelay); };
  w.require.config = config => { w.monacoVsPath = config.paths.vs; };
  // Monaco's addCommand is a global keybinding: the last registration wins.
  const keys = {}, editors = [];
  w.monaco = { KeyMod: { Shift: 1, CtrlCmd: 4, WinCtrl: 8 }, KeyCode: { Enter: 2 }, editor: { create: (el, options) => {
    if(editorError) throw editorError;
    let value = options.value, focus = () => {}, changed = () => {};
    const editor = { ariaLabel: options.ariaLabel, getValue: () => value, setValue: v => { value = v; changed(); }, getContentHeight: () => 100, layout() {},
      onDidContentSizeChange() {}, onDidChangeModelContent(fn) { changed = fn; }, onDidFocusEditorText(fn) { focus = fn; },
      addCommand(key, fn) { keys[key] = fn; }, focus: () => focus(),
      getDomNode: () => { const node = el.ownerDocument.createElement('div'); node.append(el.ownerDocument.createElement('textarea')); editor.node = node.firstChild; return node; } };
    editors.push(editor);
    return editor;
  } } };
  const shiftEnter = () => keys[1 | 2]();
  const ctrlEnter = () => keys[4 | 2]();
  const metaEnter = () => keys[8 | 2]();
  return { w, dom, editors, shiftEnter, ctrlEnter, metaEnter, keys };
}
const exercises = () => [
  { id: 1, label: 'add', starter: 'def add(a, b):\n    return a + b', tests: 'assert add(1, 2) == 3', forbiddenImports: [], forbiddenKeywords: [] },
  { id: 2, label: 'square', starter: 'def square(n):\n    pass', tests: 'assert square(3) == 9', forbiddenImports: [], forbiddenKeywords: [] },
];
const result = (w, id) => w.document.querySelector('#py-exercise-' + id + ' .py-exercise-result').textContent;
async function until(predicate, ms = 3000) {
  for (let t = 0; t < ms; t += 10) { if (predicate()) return; await tick(10); }
  throw new Error('timeout');
}

test('Check restores keyboard focus unless the student moved on', async t => {
  const {w, dom, editors} = page(exercises());
  t.after(() => dom.window.close());
  w.eval(source);
  await until(() => editors.length === 2);
  const [check, other] = w.document.querySelectorAll('.py-exercise-check');
  for (const move of [false, true]) {
    check.focus();
    check.click();
    assert.ok(check.disabled);
    w.document.body.tabIndex = -1;
    (move ? other : w.document.body).focus(); // jsdom leaves a disabled button focused
    await until(() => !check.disabled);
    assert.equal(w.document.activeElement, move ? other : check);
  }
});

test('each editor is named with the page language and the exercise label', async t => {
  const {w, dom, editors} = page(exercises());
  t.after(() => dom.window.close());
  w.__pyExerciseConfig.lang = 'nb';
  w.eval(source);
  await until(() => editors.length === 2);
  assert.deepEqual(editors.map(e => e.ariaLabel), ['Python-inndata (add)', 'Python-inndata (square)']);
});

test('an unavailable Python package gives a load message and no score until a successful retry', async t => {
  const {w, dom, editors} = page(exercises().slice(0, 1), {assetMode: 'local'});
  t.after(() => dom.window.close());
  const store = observeStore(w);
  let unavailable = true;
  w.CTMWorker.start = async () => {
    const py = fakeInterpreter();
    py.loadPackagesFromImports = async () => {
      if (unavailable) throw Object.assign(new Error('numpy 503'), {code: 'python-runtime-unavailable'});
    };
    return py;
  };
  w.eval(source);
  await until(() => editors.length && store.options);
  const check = w.document.querySelector('.py-exercise-check');
  const code = editors[0].getValue();
  check.click();
  await until(() => !check.disabled && status(w, 1).textContent);
  assert.match(result(w, 1), /Python could not be loaded from the server/);
  assert.match(status(w, 1).textContent, /Python could not be loaded/);
  assert.deepEqual(store.results, []);
  unavailable = false;
  check.click();
  await until(() => store.results.length === 1);
  assert.equal(editors[0].getValue(), code);
  assert.equal(store.results[0].score, 1);
  assert.match(result(w, 1), /All 1 test passed/);
});

test('editors appear before Python; two checks pressed while it loads keep their own results', async () => {
  const { w, dom } = page(exercises());
  let ready; w.exerciseWorker = new Promise(resolve => { ready = resolve; });
  w.eval(source);
  await until(() => w.document.querySelectorAll('.py-exercise-check').length === 2);
  await tick(20); // editors are created in Monaco's (asynchronous) require callback
  const [a, b] = w.document.querySelectorAll('.py-exercise-check');
  a.click(); b.click();
  ready(fakeInterpreter());
  await until(() => !/Checking/.test(result(w, 1) + result(w, 2)) && result(w, 1) && result(w, 2)).catch(e => { throw new Error('timeout: ' + result(w, 1) + ' | ' + result(w, 2)); });
  assert.match(result(w, 1), /All 1 test passed/);
  assert.match(result(w, 2), /0 of 1/);
  dom.window.close();
});

const status = (w, id) => w.document.querySelector('#py-exercise-' + id + ' .py-exercise-status');
test('each check gives one short result to a polite live region; the detailed result is not live', async () => {
  const { w, dom } = page(exercises());
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  w.eval(source);
  await until(() => w.document.querySelectorAll('.py-exercise-check').length === 2);
  await tick(20);
  const spoken = [];
  for (const id of [1, 2]) {
    const region = status(w, id);
    assert.equal(region.getAttribute('role'), 'status');
    assert.equal(region.getAttribute('aria-live'), 'polite');
    assert.equal(region.getAttribute('aria-atomic'), 'true');
    assert.equal(w.document.querySelector('#py-exercise-' + id + ' .py-exercise-result').getAttribute('aria-live'), null);
    new w.MutationObserver(() => { if (region.textContent) spoken.push(id + ': ' + region.textContent); }).observe(region, {childList: true, characterData: true, subtree: true});
  }
  w.document.querySelector('#py-exercise-1 .py-exercise-check').click();
  w.document.querySelector('#py-exercise-2 .py-exercise-check').click();
  await until(() => status(w, 1).textContent && status(w, 2).textContent);
  assert.equal(status(w, 1).textContent, 'All 1 test passed!');
  assert.equal(status(w, 2).textContent, '0 of 1 test passed');
  assert.deepEqual(spoken.sort(), ['1: All 1 test passed!', '2: 0 of 1 test passed']);
  // Starting a check empties the region, so the next result is spoken again.
  w.document.querySelector('#py-exercise-1 .py-exercise-check').click();
  assert.equal(status(w, 1).textContent, '');
  await until(() => status(w, 1).textContent);
  assert.equal(spoken.filter(text => text.startsWith('1:')).length, 2);
  dom.window.close();
});

test('the spoken result has no trailing colon, and an exercise without tests says what the screen says', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  w.exerciseWorker = Promise.resolve(fakeInterpreter({ noTests: true }));
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => status(w, 1).textContent);
  assert.equal(status(w, 1).textContent, '0 of 0 tests passed');
  assert.match(result(w, 1), /0 of 0 tests passed/);
  dom.window.close();
  const failing = page(exercises().slice(0, 1));
  failing.w.exerciseWorker = Promise.resolve({ ...fakeInterpreter(), runPythonAsync: async code => {
    if (code.includes('ModuleType(')) return undefined;
    return JSON.stringify({ stdout: '', student_error: 'SyntaxError: bad', tests: [] });
  }, globals: { set() {} }, toPy: v => v, loadPackagesFromImports: async () => {} });
  failing.w.eval(source);
  await until(() => failing.w.document.querySelector('.py-exercise-check'));
  await tick(20);
  failing.w.document.querySelector('.py-exercise-check').click();
  await until(() => status(failing.w, 1).textContent);
  assert.equal(status(failing.w, 1).textContent, 'Error in code');
  failing.dom.window.close();
});

test('each Check consumes a different worker, including repeated checks, and leaves the notebook untouched', async () => {
  const { w, dom } = page(exercises());
  const notebook = fakeInterpreter();
  w.qpyodideInstance = Promise.resolve(notebook);
  w.mainPyodide = notebook;
  const started = [], ended = [];
  w.CTMWorker.start = options => {
    assert.equal(options.publish, false);
    assert.equal(options.page, false);
    const py = fakeInterpreter();
    started.push(py);
    py.terminate = () => ended.push(py);
    return Promise.resolve(py);
  };
  w.eval(source);
  await until(() => w.document.querySelectorAll('.py-exercise-check').length === 2);
  await tick(20);
  const [a, b] = w.document.querySelectorAll('.py-exercise-check');
  await until(() => started.length === 1);
  a.click(); b.click();
  await until(() => ended.length === 2);
  assert.match(result(w, 1), /All 1 test passed/);
  assert.match(result(w, 2), /0 of 1/);
  a.click();
  await until(() => ended.length === 3);
  assert.equal(started.length, 3);
  assert.equal(new Set(started).size, 3);
  assert.deepEqual(ended, started);
  assert.deepEqual(started.map(py => py.runs), [1, 1, 1]);
  assert.equal(w.mainPyodide, notebook);
  assert.equal(notebook.runs, 0);
  assert.equal(notebook.modules.size, 0);
  dom.window.close();
});

test('an unreachable code editor shows a message instead of an empty page', async () => {
  const { w, dom } = page(exercises(), { monaco: false });
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  w.eval(source);
  await until(() => w.document.querySelectorAll('.py-exercise-error').length === 2);
  assert.match(w.document.querySelector('#py-exercise-1').textContent, /code editor could not be loaded/);
  dom.window.close();
});

test('the page is set up once: one editor per exercise', async () => {
  const { w, dom, editors } = page(exercises());
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  w.eval(source);
  await until(() => w.document.querySelectorAll('.py-exercise-check').length === 2);
  await tick(50);
  assert.equal(editors.length, 2);
  assert.equal(w.document.querySelectorAll('.py-exercise-check').length, 2);
  dom.window.close();
});

test('Shift+Enter checks the focused exercise, once while a check runs', async () => {
  const { w, dom, editors, shiftEnter } = page(exercises());
  const interpreter = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(interpreter);
  w.eval(source);
  await until(() => editors.length === 2);
  await tick(20);
  editors[0].focus();         // the second editor registered last; focus re-binds
  shiftEnter(); shiftEnter(); // a second press while running is ignored
  await until(() => /passed|test/.test(result(w, 1)));
  await tick(50);
  assert.match(result(w, 1), /All 1 test passed/);
  assert.equal(result(w, 2), '');
  assert.equal(interpreter.runs, 1);
  dom.window.close();
});

test('Ctrl+Enter (Cmd+Enter) checks as Shift+Enter does, once, and the editor says so', async () => {
  const { w, dom, editors, shiftEnter, ctrlEnter, metaEnter, keys } = page(exercises());
  const interpreter = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(interpreter);
  w.eval(source);
  await until(() => editors.length === 2);
  await tick(20);
  assert.equal(keys[1 | 2], keys[4 | 2] ? keys[1 | 2] : null);
  assert.equal(typeof keys[4 | 2], 'function');
  assert.equal(keys[8 | 2], keys[4 | 2], 'the other of Ctrl and Cmd is bound to the same check');
  assert.equal(editors[0].node && editors[0].node.getAttribute('aria-keyshortcuts'), 'Shift+Enter Control+Enter Meta+Enter');
  editors[0].focus();
  ctrlEnter(); ctrlEnter(); // a second press while running is ignored
  await until(() => /passed|test/.test(result(w, 1)));
  await tick(50);
  assert.match(result(w, 1), /All 1 test passed/);
  assert.equal(interpreter.runs, 1);
  shiftEnter();
  await until(() => interpreter.runs === 2);
  await tick(50);
  metaEnter();
  await until(() => interpreter.runs === 3);
  dom.window.close();
});

test('an editor that arrives after the 60 s limit still replaces the message', { timeout: 90000 }, async () => {
  const { w, dom, editors } = page(exercises().slice(0, 1), { monacoDelay: 61000, editorDelay: 0 });
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-error'), 62000);
  await until(() => editors.length === 1, 5000);
  assert.equal(w.document.querySelector('.py-exercise-error'), null);
  dom.window.close();
});

test('Python that never finishes loading reports a message and a later Check retries', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  let loads = 0;
  w.__qExercisePyodideTimeout = 100;
  w.CTMWorker = {start: () => ++loads === 1
    ? new Promise((_, reject) => setTimeout(() => {
        const error = new Error('Python did not finish loading');
        error.code = 'pyodide-timeout';
        reject(error);
      }, 100))
    : Promise.resolve(fakeInterpreter())};
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => /Python could not be loaded/.test(result(w, 1)));
  w.document.querySelector('.py-exercise-check').click();
  await until(() => /passed/.test(result(w, 1)));
  assert.equal(loads, 2);
  dom.window.close();
});

test('a long check in a worker runtime offers Stop, and stopping is reported', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  w.__pyExerciseSlowCheckMs = 30;
  const interpreter = fakeInterpreter();
  let reject, terminations = 0;
  const run = interpreter.runPythonAsync;
  interpreter.runPythonAsync = code => code.includes('.call(globals())') ? new Promise((_, r) => { reject = r; }) : run(code);
  interpreter.terminate = () => { terminations++; reject(new Error('Python worker was terminated.')); };
  w.exerciseWorker = Promise.resolve(interpreter);
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => w.document.querySelector('.py-exercise-stop'));
  w.document.querySelector('.py-exercise-stop').click();
  await until(() => /Stopped/.test(result(w, 1)));
  assert.equal(terminations, 1);
  assert.equal(w.document.querySelector('.py-exercise-check').disabled, false);
  dom.window.close();
});

test('loading packages does not count towards stop-after', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  w.__pyExerciseSlowCheckMs = 30;
  const interpreter = fakeInterpreter();
  interpreter.loadPackagesFromImports = () => tick(300);   // a slow network
  w.exerciseWorker = Promise.resolve(interpreter);
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  let offered = false;
  const observer = new w.MutationObserver(() => { offered = offered || !!w.document.querySelector('.py-exercise-stop'); });
  observer.observe(w.document.body, { childList: true, subtree: true });
  w.document.querySelector('.py-exercise-check').click();
  await until(() => /passed|✓|1\/1/i.test(result(w, 1)) && !w.document.querySelector('.py-exercise-running'));
  observer.disconnect();
  assert.equal(offered, false);
  dom.window.close();
});

test('a package load that never finishes still offers Stop, after the load limit', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  w.__pyExerciseSlowCheckMs = 30;
  w.__qExercisePyodideTimeout = 200;   // the load limit, shortened for the test
  const interpreter = fakeInterpreter();
  let rejectLoad;
  interpreter.loadPackagesFromImports = () => new Promise((_, reject) => { rejectLoad = reject; });
  interpreter.terminate = () => rejectLoad(new Error('Python worker was terminated.'));
  w.exerciseWorker = Promise.resolve(interpreter);
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await tick(100);
  assert.equal(w.document.querySelector('.py-exercise-stop'), null, 'not before the load limit');
  await until(() => w.document.querySelector('.py-exercise-stop'), 3000);
  w.document.querySelector('.py-exercise-stop').click();
  await until(() => /Stopped/.test(result(w, 1)));
  assert.equal(w.document.querySelector('.py-exercise-check').disabled, false);
  dom.window.close();
});

test('stopping one private check leaves the notebook and the queued check unaffected', async () => {
  const { w, dom } = page(exercises());
  w.__pyExerciseSlowCheckMs = 30;
  const first = fakeInterpreter(), second = fakeInterpreter(), notebook = fakeInterpreter();
  w.mainPyodide = notebook;
  w.qpyodideInstance = Promise.resolve(notebook);
  let reject, ends = 0, starts = 0;
  const run = first.runPythonAsync;
  first.runPythonAsync = code => code.includes('.call(globals())') ? new Promise((_, r) => { reject = r; }) : run(code);
  first.terminate = () => { ends++; reject(new Error('Stopped by the learner')); };
  w.CTMWorker.start = () => Promise.resolve(++starts === 1 ? first : second);
  w.eval(source);
  await until(() => w.document.querySelectorAll('.py-exercise-check').length === 2);
  await tick(20);
  const [a, b] = w.document.querySelectorAll('.py-exercise-check');
  a.click(); b.click();
  await until(() => w.document.querySelector('#py-exercise-1 .py-exercise-stop'));
  const withdraw = w.document.querySelector('#py-exercise-2 .py-exercise-stop');
  withdraw.focus();
  withdraw.click();
  await until(() => /Stopped/.test(result(w, 2)));
  assert.equal(w.document.activeElement, b);
  assert.equal(ends, 0);
  b.click();
  const stop = w.document.querySelector('#py-exercise-1 .py-exercise-stop');
  stop.focus();
  stop.click();
  await until(() => /Stopped/.test(result(w, 1)) && /0 of 1/.test(result(w, 2)));
  assert.equal(first.runs, 0);
  assert.equal(second.runs, 1);
  assert.equal(ends, 1);
  assert.equal(starts, 2);
  assert.equal(w.mainPyodide, notebook);
  dom.window.close();
});

test('a notebook restart during a check neither cancels nor replays the check', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  const privateWorker = fakeInterpreter(), notebook = fakeInterpreter(), replacement = fakeInterpreter();
  w.qpyodideInstance = Promise.resolve(notebook);
  w.mainPyodide = notebook;
  let starts = 0;
  const run = privateWorker.runPythonAsync;
  privateWorker.runPythonAsync = async code => {
    if (code.includes('.call(globals())')) {
      w.mainPyodide = replacement;
      w.qpyodideInstance = Promise.resolve(replacement);
    }
    return run(code);
  };
  w.CTMWorker.start = () => { starts++; return Promise.resolve(privateWorker); };
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => /passed|error/i.test(result(w, 1)));
  assert.match(result(w, 1), /All 1 test passed/);
  assert.equal(privateWorker.runs, 1);
  assert.equal(replacement.runs, 0);
  assert.equal(starts, 1);
  dom.window.close();
});

test('an error on the same runtime is not repeated', async () => {
  const { w, dom } = page(exercises().slice(0, 1));
  const interpreter = fakeInterpreter();
  let calls = 0;
  const run = interpreter.runPythonAsync;
  interpreter.runPythonAsync = async code => {
    if (code.includes('.call(globals())')) { calls++; throw new Error('BaseException: restarted by the learner code'); }
    return run(code);
  };
  w.exerciseWorker = Promise.resolve(interpreter);
  w.eval(source);
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => /Unexpected error/.test(result(w, 1)));
  assert.equal(calls, 1);
  dom.window.close();
});


// Store doubles observe only the component boundary. Storage transactions,
// debounce cancellation and privacy switches are tested in ctm-libs.
function observeStore(w, restored) {
  const calls = {changes: 0, clears: 0, results: [], options: null};
  w.CTMStore = {
    register(options) {
      calls.options = options;
      return {
        restore() {
          if (restored && restored.state === 'restored') options.write(restored.record.inputs, restored);
          return restored || {state: 'empty'};
        },
        changed() { calls.changes++; },
        clear() { calls.clears++; options.clear(); },
        result(value) { calls.results.push(value); }
      };
    }
  };
  return calls;
}

test('store restore never checks Python or schedules a synthetic editor save; Reset removes the answer', async () => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  const py = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(py);
  const calls = observeStore(w, {state: 'restored', record: {inputs: {code: 'saved code'}, result: {status: 'partial', score: .5}}});
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  assert.equal(editors[0].getValue(), 'saved code');
  assert.equal(py.runs, 0);
  assert.equal(calls.changes, 0);
  assert.match(result(w, 1), /partly correct\s*\(50\s*%\)/);
  editors[0].setValue('edit before reset');
  assert.equal(calls.changes, 1);
  w.document.querySelector('.py-exercise-reset').click();
  assert.equal(calls.clears, 1);
  assert.equal(calls.changes, 1, 'reset setValue must not ask for another save');
  assert.equal(editors[0].getValue(), exercises()[0].starter);
  assert.equal(calls.options.read(), null, 'starter removes the answer record');
  assert.equal(result(w, 1), '');
  dom.window.close();
});

test('changed source offers readonly saved code and never fills current inputs', async () => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  const py = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(py);
  const calls = observeStore(w, {state: 'changed', outdated: true, record: {inputs: {code: 'old answer'}}});
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  assert.equal(editors[0].getValue(), exercises()[0].starter);
  assert.equal(w.document.querySelector('.py-exercise-saved-outdated pre').textContent, 'old answer');
  assert.equal(calls.changes, 0);
  assert.equal(w.document.querySelector('.py-exercise-saved-outdated button'), null);
  assert.equal(editors[0].getValue(), exercises()[0].starter);
  assert.equal(calls.changes, 0);
  assert.equal(py.runs, 0);
  dom.window.close();
});

test('a result from code edited while checking cannot replace current feedback or be saved', async () => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  const py = fakeInterpreter();
  let rejectLoad, ended = 0;
  py.loadPackagesFromImports = () => new Promise((_, reject) => { rejectLoad = reject; });
  py.terminate = () => { ended++; rejectLoad(new Error('Cancelled after edit')); };
  w.exerciseWorker = Promise.resolve(py);
  const calls = observeStore(w);
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => rejectLoad);
  editors[0].setValue('different code');
  await until(() => !w.document.querySelector('.py-exercise-check').disabled);
  assert.equal(ended, 1);
  assert.deepEqual(calls.results, []);
  assert.equal(result(w, 1), '');
  dom.window.close();
});

test('legacy pyex lookup gives current path priority, then html, and removes only found variants', async () => {
  for (const pathname of ['/course/page.html', '/course/page', '/course/', '/course/index', '/course/index.html']) {
    const {w, dom, editors} = page(exercises().slice(0, 1));
    w.history.replaceState({}, '', pathname);
    w.exerciseWorker = Promise.resolve(fakeInterpreter());
    const calls = observeStore(w);
    const base = pathname.includes('index') || pathname.endsWith('/') ? '/course/index' : '/course/page';
    const keys = [base + '.html', base, ...(base.endsWith('index') ? ['/course/'] : [])];
    keys.forEach(p => w.localStorage.setItem('pyex|' + p + '|add', 'code:' + p));
    w.localStorage.setItem('pyex|/other/page|add', 'other course');
    w.eval(source);
    await until(() => editors.length === 1 && calls.options);
    const adapter = calls.options.legacy[0];
    let found = adapter.read();
    assert.equal(found.inputs.code, 'code:' + pathname);
    w.localStorage.removeItem('pyex|' + pathname + '|add');
    found = adapter.read();
    const expected = keys.find(p => p !== pathname);
    assert.equal(found.inputs.code, 'code:' + expected);
    adapter.remove(found);
    assert.equal(adapter.read(), null);
    assert.equal(w.localStorage.getItem('pyex|/other/page|add'), 'other course');
    dom.window.close();
  }
});


test('a starter re-saved by an old cached page migrates as a deletion marker', async () => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  const calls = observeStore(w);
  w.localStorage.setItem('pyex|/p.html|add', exercises()[0].starter);
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  const candidate = calls.options.legacy[0].read();
  assert.equal(candidate.inputs, null);
  assert.equal(w.localStorage.getItem('pyex|/p.html|add'), exercises()[0].starter, 'read alone must not delete');
  calls.options.legacy[0].remove(candidate);
  assert.equal(w.localStorage.getItem('pyex|/p.html|add'), null);
  dom.window.close();
});


test('Copy answer is available with saving off and copies current code without running Python', async () => {
  const data = exercises().slice(0, 1);
  data[0].save = false;
  const {w, dom, editors} = page(data);
  const py = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(py);
  const copied = [];
  w.CTMCopy = {text: async (text, options) => { copied.push({text, options}); return {method: 'clipboard'}; }};
  const calls = observeStore(w);
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  assert.equal(calls.options.save, false);
  const button = w.document.querySelector('.py-exercise-copy');
  assert.equal(button.disabled, false);
  editors[0].setValue('print("my unsaved answer")');
  button.click();
  await until(() => copied.length === 1);
  assert.equal(copied[0].text, 'print("my unsaved answer")');
  assert.ok(copied[0].options.label.includes('add'));
  assert.equal(py.runs, 0);
  w.document.querySelector('.py-exercise-reset').click();
  button.click();
  await until(() => copied.length === 2);
  assert.equal(copied[1].text, data[0].starter);
  assert.equal(py.runs, 0);
  dom.window.close();
});

test('a saved date follows the Nynorsk page language', async t => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  t.after(() => dom.window.close());
  w.__pyExerciseConfig.lang = 'nn';
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  const at = '2026-03-04T12:00:00';
  const calls = observeStore(w, {state: 'restored', record: {inputs: {code: 'saved answer'}, result: {at, status: 'correct'}}});
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  const result = w.document.querySelector('.py-exercise-saved-result');
  assert.ok(result.textContent.includes(new Date(at).toLocaleDateString('nb')), result.textContent);
});

test('forget discards saved offers and gray results without changing live editor or output', async () => {
  for (const state of ['restored', 'changed', 'withdrawn']) {
    const {w, dom, editors} = page(exercises().slice(0, 1));
    const py = fakeInterpreter();
    w.exerciseWorker = Promise.resolve(py);
    const calls = observeStore(w, {state, outdated: state !== 'restored',
      record: {inputs: {code: 'saved answer'}, result: {at: '2026-10-20', status: 'partial', score: .5}}});
    w.eval(source);
    await until(() => editors.length === 1 && calls.options);
    const liveCode = editors[0].getValue();
    const output = w.document.createElement('pre'); output.textContent = 'keep current output';
    w.document.querySelector('.py-exercise-result').append(output);
    const sibling = w.document.createElement('div');
    sibling.className = 'py-exercise-saved-result'; sibling.textContent = 'another exercise history';
    w.document.body.append(sibling);
    assert.ok(w.document.querySelector('#py-exercise-1 .py-exercise-saved-result'));
    calls.options.forget(); calls.options.forget();
    assert.equal(editors[0].getValue(), liveCode);
    assert.equal(output.isConnected, true);
    assert.equal(output.textContent, 'keep current output');
    assert.equal(w.document.querySelector('.py-exercise-saved-outdated'), null);
    assert.equal(w.document.querySelector('#py-exercise-1 .py-exercise-saved-result'), null);
    assert.equal(sibling.textContent, 'another exercise history');
    assert.equal(sibling.isConnected, true);
    assert.equal(calls.changes, 0);
    assert.deepEqual(calls.results, []);
    assert.equal(py.runs, 0);
    dom.window.close();
  }
});

test('feedback includes a named note from the exercise’s own reading step', async t => {
  const exercise = {...exercises()[0], task: 'Add two numbers.', feedbackContext: {mode: 'explicit', refs: 'lesson'}};
  const {w, dom} = page([exercise]);
  t.after(() => dom.window.close());
  const step = w.document.createElement('details');
  step.open = true;
  step.innerHTML = '<p class="ai-context" id="lesson">Use arithmetic operators.</p>';
  w.document.body.append(step);
  step.append(w.document.querySelector('.py-exercise-cell'));
  w.__pyExerciseConfig.feedback = true;
  for (const code of sources(['feedback/feedback-core.js', 'feedback/feedback-dom.js', 'feedback/ai-feedback.js'])) w.eval(code);
  w.eval(fs.readFileSync(path.join(__dirname, '../_extensions/py-exercise/py-exercise-feedback.js'), 'utf8'));
  w.eval(source);
  await until(() => step.querySelector('.py-exercise-feedback'));
  step.querySelector('.py-exercise-feedback').click();
  await until(() => step.querySelector('.ai-feedback-prompt'));
  assert.match(step.querySelector('.ai-feedback-prompt').textContent, /Use arithmetic operators\./);
});

test('forget preserves a current check assessment and feedback adapter state', async () => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  const py = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(py);
  const calls = observeStore(w);
  let adapterOptions, resets = 0, invalidations = 0;
  w.__pyExerciseConfig.feedback = true;
  w.PyExerciseFeedback = {attach(options) {
    adapterOptions = options;
    return {reset() {resets++;}, invalidate() {invalidations++;}};
  }};
  w.eval(source);
  await until(() => editors.length === 1 && calls.options && adapterOptions);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => /passed/.test(result(w, 1)));
  const assessment = adapterOptions.getAssessment(), output = result(w, 1), before = invalidations, beforeResets = resets;
  assert.ok(assessment);
  calls.options.forget();
  assert.equal(adapterOptions.getAssessment(), assessment);
  assert.equal(result(w, 1), output);
  assert.equal(editors[0].getValue(), exercises()[0].starter);
  assert.equal(invalidations, before);
  assert.equal(resets, beforeResets);
  assert.equal(py.runs, 1);
  dom.window.close();
});

test('explicit Reset removes old offers and saved results without saving the starter', async () => {
  const {w, dom, editors} = page(exercises().slice(0, 1));
  const calls = observeStore(w, {state: 'changed', outdated: true,
    record: {inputs: {code: 'old answer'}, result: {at: '2026-10-20', status: 'wrong', score: 0}}});
  w.exerciseWorker = Promise.resolve(fakeInterpreter());
  w.eval(source);
  await until(() => editors.length === 1 && calls.options);
  assert.ok(w.document.querySelector('.py-exercise-saved-outdated'));
  w.document.querySelector('.py-exercise-reset').click();
  assert.equal(w.document.querySelector('.py-exercise-saved-outdated'), null);
  assert.equal(w.document.querySelector('.py-exercise-saved-result'), null);
  assert.equal(editors[0].getValue(), exercises()[0].starter);
  assert.equal(calls.changes, 0);
  assert.equal(result(w, 1), '');
  dom.window.close();
});

test('Monaco loader and AMD base use the actual shared resolver on nested CDN/local pages', async () => {
  for (const assetMode of ['cdn', 'local']) {
    const {w,dom,editors}=page(exercises().slice(0,1),{assetMode,pageURL:'https://example.org/course/unit/p.html'});
    const amd=w.require; delete w.require;
    w.exerciseWorker=Promise.resolve(fakeInterpreter());
    w.eval(sharedSource);
    const loaded=[];
    w.MathExerciseRuntime.loadScript=async url=>{loaded.push(url);w.require=amd;};
    w.eval(componentSource);
    await until(()=>editors.length===1);
    const entry=assetTable.assets['monaco-editor'];
    const base=assetMode==='local' ? 'https://example.org/course/_ctm-assets/'+entry.local.replaceAll('{version}',entry.version) :
      entry.cdn.replaceAll('{version}',entry.version);
    assert.deepEqual(loaded,[base+'min/vs/loader.js']);
    assert.equal(w.monacoVsPath,base+'min/vs');
    assert.ok(/^https:\/\//.test(w.monacoVsPath),'AMD base is absolute');
    if(assetMode==='local')assert.equal(new URL(w.monacoVsPath).origin,w.location.origin);
    dom.window.close();
  }
});

test('local editor and Python failures name the course server, not a CDN', async () => {
  const editor=page(exercises().slice(0,1),{monaco:false,assetMode:'local'});
  editor.w.exerciseWorker=Promise.resolve(fakeInterpreter());editor.w.eval(source);
  await until(()=>editor.w.document.querySelector('.py-exercise-error'));
  const editorText=editor.w.document.querySelector('.py-exercise-error').textContent;
  assert.match(editorText,/server/);assert.doesNotMatch(editorText,/cdn\.jsdelivr\.net/);
  editor.dom.window.close();
  const python=page(exercises().slice(0,1),{assetMode:'local'});
  python.w.CTMWorker={start:async()=>{throw new Error('Failed to load: https://course.test/site_libs/pyodide-worker-core.js');}};
  python.w.eval(source);await until(()=>python.w.document.querySelector('.py-exercise-check'));
  await tick(20);python.w.document.querySelector('.py-exercise-check').click();
  await until(()=>python.w.document.querySelector('.py-exercise-result .py-exercise-error'));
  const pythonText=python.w.document.querySelector('.py-exercise-result').textContent;
  assert.match(pythonText,/server/);assert.doesNotMatch(pythonText,/cdn\.jsdelivr\.net/);
  python.dom.window.close();
});

test('initial UI barrier waits for actual asynchronous editor construction without waiting for Python', async()=>{
  const {w,dom,editors}=page(exercises(),{monacoDelay:30});
  w.exerciseWorker=new Promise(()=>{});
  w.eval(source);
  let ready=false;
  const barrier=w.MathExerciseRuntime.whenInitialUIReady().then(()=>{ready=true;});
  await tick(35); assert.equal(editors.length,0,'second AMD callbacks still pending'); assert.equal(ready,false);
  await barrier; assert.equal(editors.length,2); assert.equal(ready,true);
  assert.equal(w.document.querySelectorAll('.py-exercise-check').length,2); dom.window.close();
});

test('initial UI reports per-editor AMD, create and layout failures instead of waiting until deadline',async()=>{
  for(const stage of ['amd','create','layout']) {
    const error=new Error(stage+' failed');
    const {w,dom}=page(exercises().slice(0,1),{editorError:stage==='create'?error:null,secondRequireError:stage==='amd'?error:null});
    w.exerciseWorker=new Promise(()=>{});
    const errors=[];w.console.error=(...args)=>errors.push(args);
    w.eval(source);
    if(stage==='layout')w.CTMLayout.fitEditor=()=>{throw error;};
    await assert.rejects(w.MathExerciseRuntime.whenInitialUIReady(),e=>e===error);
    assert.match(w.document.querySelector('.py-exercise-error').textContent,/code editor could not be loaded/);
    assert.equal(w.document.querySelector('.py-exercise-check').disabled,true);
    assert.equal(w.document.querySelector('.py-exercise-reset').disabled,true);
    assert.equal(errors.length,1);assert.equal(errors[0][1],error);dom.window.close();
  }
});

test('a deferred script initializes after DOMContentLoaded without waiting for another event',async()=>{
  const {w,dom,editors}=page(exercises());
  await new Promise(resolve=>w.document.addEventListener('DOMContentLoaded',resolve,{once:true}));
  // Deferred dependencies can finish after DOMContentLoaded but still before load.
  Object.defineProperty(w.document,'readyState',{configurable:true,get:()=> 'interactive'});
  w.exerciseWorker=Promise.resolve(fakeInterpreter());
  w.eval(source);
  await until(()=>editors.length===2);
  assert.equal(w.document.querySelectorAll('.py-exercise-check').length,2);
  dom.window.close();
});

test('a failed editor stays local while another exercise can Check without JSXGraph or speech',async()=>{
  const {w,dom,editors}=page(exercises());
  w.exerciseWorker=Promise.resolve(fakeInterpreter());
  const create=w.monaco.editor.create;
  let first=true;
  w.monaco.editor.create=(...args)=>{
    if(first){first=false;throw new Error('first editor failed');}
    return create(...args);
  };
  w.console.error=()=>{};
  assert.equal(w.JXG,undefined);assert.equal(w.speechSynthesis,undefined);
  w.eval(source);
  await assert.rejects(w.MathExerciseRuntime.whenInitialUIReady(),/first editor failed/);
  await until(()=>editors.length===1);
  const buttons=w.document.querySelectorAll('.py-exercise-check');
  assert.equal(buttons[0].disabled,true);assert.equal(buttons[1].disabled,false);
  buttons[1].click();
  await until(()=>/0 of 1/.test(result(w,2)));
  assert.match(result(w,2),/0 of 1/);
  dom.window.close();
});


// Export results and Download as JSON with the real ctm-libs store: the last check is saved
// with the answer, and a reloaded page counts it while the code is unchanged.
const storeSource = sources(['ui/ctm-store.js'])[0];
const savedExercises = () => exercises().map(e => ({ ...e, storeId: e.label, source: 'src-' + e.label }));
const GOOD = 'def add(a, b):\n    return a + b  # mine';

async function openWithStore(saved, { exs = savedExercises(), submission = true } = {}) {
  const p = page(exs);
  const { w } = p;
  w.__pyExerciseConfig = { submission, submissionKey: 'k', lang: 'en' };
  for (const [name, value] of Object.entries(saved || {})) w.localStorage.setItem(name, value);
  const py = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(py);
  w.TextEncoder = TextEncoder; // the real store sizes its records with it; jsdom has none
  w.eval(sharedSource);
  w.eval(storeSource);
  w.eval(componentSource);
  await until(() => p.editors.length === exs.length && w.document.querySelectorAll('.py-exercise-check').length === exs.length);
  await tick(20);
  const stored = () => Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => [w.localStorage.key(i), w.localStorage.getItem(w.localStorage.key(i))]));
  const exported = async () => {
    w.document.getElementById('py-submission-student-id').value = 's1';
    w.document.getElementById('py-submission-quiz-id').value = 'q1';
    const before = py.encoded.length;
    w.document.querySelector('.py-submission-export-btn').click();
    await until(() => py.encoded.length > before);
    return py.encoded[py.encoded.length - 1].results;
  };
  const downloaded = () => {
    let text = null;
    w.Blob = class { constructor(parts) { this.text = parts.join(''); } };
    w.URL.createObjectURL = blob => { text = blob.text; return 'blob:x'; };
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = () => {};
    w.document.querySelector('.py-download-btn').click();
    return JSON.parse(text).exercises;
  };
  return { ...p, py, stored, exported, downloaded };
}

async function checkedAndSaved(code = GOOD) {
  const first = await openWithStore(null);
  first.editors[0].setValue(code);
  first.w.document.querySelectorAll('.py-exercise-check')[0].click();
  await until(() => /passed|0 of 1/.test(result(first.w, 1))).catch(e => { throw new Error('result: [' + result(first.w, 1) + ']'); });
  return first;
}

test('clearing saved answers stops active and queued checks and frees the next exercise', async t => {
  const { w, dom, py, editors } = await openWithStore(null);
  t.after(() => dom.window.close());
  const [a, b] = w.document.querySelectorAll('.py-exercise-check');
  const events = [];
  w.document.addEventListener('ctm:result', event => events.push(event.detail.id));
  let cancel, ended = 0;
  const run = py.runPythonAsync;
  py.runPythonAsync = code => code.includes('.call(globals())')
    ? new Promise((_, reject) => { cancel = reject; }) : run(code);
  py.terminate = () => { ended++; cancel(new Error('Stopped')); };
  const next = fakeInterpreter();
  w.exerciseWorker = Promise.resolve(next);
  w.__pyExerciseSlowCheckMs = 10;
  editors[0].setValue('while True: pass');
  a.click();
  await until(() => w.document.querySelector('.py-exercise-stop'));
  b.click();
  w.CTMStore.clearPage();
  assert.equal(ended, 1);
  await until(() => !a.disabled && !b.disabled);
  assert.equal(editors[0].getValue(), exercises()[0].starter);
  assert.equal(result(w, 1) + result(w, 2), '');
  assert.deepEqual(events, []);
  const draft = 'def square(n): return n + n';
  editors[1].setValue(draft);
  b.click();
  await until(() => !b.disabled);
  assert.equal(editors[1].getValue(), draft);
  assert.equal(next.runs, 1);
  assert.deepEqual(events, ['square']);
});

test('export and download count the saved check after a reload, while the code is unchanged', async () => {
  const first = await checkedAndSaved();
  const saved = first.stored();
  assert.deepEqual((await first.exported())[0], { label: 'add', passed: 1, total: 1, tests: [true] }, 'before the reload');
  first.dom.window.close();

  const second = await openWithStore(saved);
  assert.equal(second.editors[0].getValue(), GOOD);
  assert.match(result(second.w, 1), /Last checked/);
  assert.deepEqual(await second.exported(), [
    { label: 'add', passed: 1, total: 1, tests: [true] },
    { label: 'square', passed: 0, total: 0, tests: [] },
  ]);
  const download = second.downloaded();
  assert.deepEqual(download[0].result, { label: 'add', passed: 1, total: 1, tests: [true] });
  assert.equal(download[0].code, GOOD);
  assert.equal(download[1].result, null);
  assert.equal(second.py.runs, 0, 'nothing is checked again');
  second.dom.window.close();
});

test('an edit after the reload drops the saved check from export and download', async () => {
  const first = await checkedAndSaved();
  const saved = first.stored();
  first.dom.window.close();
  const second = await openWithStore(saved);
  assert.equal((await second.exported())[0].passed, 1);
  second.editors[0].setValue(GOOD + ' # edited');
  const [add] = await second.exported();
  assert.deepEqual(add, { label: 'add', passed: 0, total: 0, tests: [] });
  assert.equal(second.downloaded()[0].result, null);
  second.dom.window.close();
});

test('a failing check is saved with its per-test results', async () => {
  const first = await checkedAndSaved('def add(a, b):\n    return a - b');
  const saved = first.stored();
  first.dom.window.close();
  const second = await openWithStore(saved);
  assert.deepEqual((await second.exported())[0], { label: 'add', passed: 0, total: 1, tests: [false] });
  second.dom.window.close();
});

test('checking the starter saves the result without copying the code, and Reset forgets it', async () => {
  const first = await openWithStore(null);
  const record = p => Object.entries(p.stored()).find(([key]) => key.endsWith('|add'))?.[1];
  assert.equal(record(first), undefined);
  first.w.document.querySelector('.py-exercise-check').click();
  await until(() => /passed/.test(result(first.w, 1)));
  assert.deepEqual(JSON.parse(record(first) || '{}').inputs, {starter: true, checked: [true]});
  const saved = first.stored();
  first.dom.window.close();

  const second = await openWithStore(saved);
  assert.equal(second.editors[0].getValue(), exercises()[0].starter);
  assert.match(result(second.w, 1), /Last checked/);
  assert.equal((await second.exported())[0].passed, 1);
  assert.equal(second.downloaded()[0].result.passed, 1);
  assert.equal(second.py.runs, 0);
  second.w.document.querySelector('.py-exercise-reset').click();
  assert.equal(record(second), undefined);
  assert.equal(second.downloaded()[0].result, null);
  second.dom.window.close();

  const exs = savedExercises();
  exs[0].source = 'revised';
  exs[0].starter = 'def add(a, b): pass';
  const revised = await openWithStore(saved, { exs });
  assert.equal(revised.editors[0].getValue(), exs[0].starter);
  assert.equal(revised.downloaded()[0].result, null);
  assert.equal(revised.w.document.querySelector('.py-exercise-saved-outdated'), null);
  revised.dom.window.close();
});

test('a saved check of another version of the exercise is not counted', async () => {
  const first = await checkedAndSaved();
  const saved = first.stored();
  first.dom.window.close();
  const control = await openWithStore(saved);
  assert.equal((await control.exported())[0].passed, 1, 'the same version counts');
  control.dom.window.close();
  const changed = savedExercises(); changed[0].source = 'src-changed';
  const second = await openWithStore(saved, { exs: changed });
  assert.deepEqual((await second.exported())[0], { label: 'add', passed: 0, total: 0, tests: [] });
  second.dom.window.close();
});

test('a record saved without the per-test results, or with results that do not match its score, is not counted', async () => {
  const first = await checkedAndSaved();
  const saved = first.stored();
  first.dom.window.close();
  const name = Object.keys(saved).find(key => key.endsWith('add'));
  const control = await openWithStore(saved);
  assert.equal((await control.exported())[0].passed, 1, 'the untouched record counts');
  control.dom.window.close();
  for (const tamper of [
    record => { delete record.inputs.checked; },
    record => { record.inputs.checked = [false]; },
    record => { record.inputs.checked = ['yes']; },
    record => { record.inputs.checked = []; },
  ]) {
    const record = JSON.parse(saved[name]); tamper(record);
    const second = await openWithStore({ ...saved, [name]: JSON.stringify(record) });
    assert.deepEqual((await second.exported())[0], { label: 'add', passed: 0, total: 0, tests: [] });
    second.dom.window.close();
  }
});

test('an exercise with save: false counts in its session and is not counted after a reload', async () => {
  const exs = savedExercises(); exs[0].save = false;
  const first = await openWithStore(null, { exs });
  first.editors[0].setValue(GOOD);
  first.w.document.querySelectorAll('.py-exercise-check')[0].click();
  await until(() => /passed/.test(result(first.w, 1)));
  assert.equal((await first.exported())[0].passed, 1, 'counts in the session');
  const saved = first.stored();
  assert.equal(Object.keys(saved).filter(key => key.endsWith('add')).length, 0, 'no record is written');
  first.dom.window.close();
  const second = await openWithStore(saved, { exs });
  assert.deepEqual((await second.exported())[0], { label: 'add', passed: 0, total: 0, tests: [] });
  second.dom.window.close();
});

test('editing and then undoing back to the checked code does not bring the result back', async () => {
  const first = await checkedAndSaved();
  assert.equal((await first.exported())[0].passed, 1);
  first.editors[0].setValue(GOOD + ' # more');
  first.editors[0].setValue(GOOD);
  assert.deepEqual((await first.exported())[0], { label: 'add', passed: 0, total: 0, tests: [] }, 'in the session');
  await tick(400); // the store saves the answer 250 ms after the last edit
  const saved = first.stored();
  first.dom.window.close();
  const second = await openWithStore(saved);
  assert.equal(second.editors[0].getValue(), GOOD);
  assert.deepEqual((await second.exported())[0], { label: 'add', passed: 0, total: 0, tests: [] }, 'after a reload');
  second.dom.window.close();
});

test('a reload before the save delay never pairs edited code with the old result', async () => {
  const first = await checkedAndSaved();
  first.editors[0].setValue(GOOD + ' # edited');
  const early = first.stored(); // nothing saved yet: the check is still the stored answer
  first.w.dispatchEvent(new first.w.Event('pagehide')); // leaving the page saves the edit at once
  const left = first.stored();
  first.dom.window.close();
  const before = await openWithStore(early);
  assert.equal(before.editors[0].getValue(), GOOD);
  assert.equal((await before.exported())[0].passed, 1, 'the old code goes with its own result');
  before.dom.window.close();
  const after = await openWithStore(left);
  assert.equal(after.editors[0].getValue(), GOOD + ' # edited');
  assert.deepEqual((await after.exported())[0], { label: 'add', passed: 0, total: 0, tests: [] });
  after.dom.window.close();
});

// check(...) in the tests: the page passes the texts of a failed case without a hint (ctm-libs' catalogue, the page's language)
// to Python with the other messages, and tells it to leave check alone when the learner writes a function named check.
test('a check run gets the check() texts in the page language, and the learner-check flag', async t => {
  const {w, dom, editors} = page([
    { id: 1, label: 'add', starter: 'def add(a, b):\n    return a + b', tests: 'check(add(1, 2), 3)', forbiddenImports: [], forbiddenKeywords: [] },
    { id: 2, label: 'own', starter: 'def check(pw):\n    return a + b', tests: 'assert check("abcd")', forbiddenImports: [], forbiddenKeywords: [], learnerCheck: true },
  ]);
  t.after(() => dom.window.close());
  w.__pyExerciseConfig.lang = 'nb';
  const runs = [];
  w.CTMWorker.start = async () => {
    const py = fakeInterpreter();
    const set = py.globals.set;
    py.globals.set = (name, value) => {
      if (name === '_ctm_py_request' && JSON.parse(value).function === 'run') runs.push(JSON.parse(value).args);
      set(name, value);
    };
    return py;
  };
  w.eval(source);
  await until(() => editors.length === 2);
  const nb = w.CTMLocales.table('py-exercise', 'nb');
  for (const id of [1, 2]) {
    const button = w.document.querySelector('#py-exercise-' + id + ' .py-exercise-check');
    button.click();
    await until(() => runs.length === id && !button.disabled);
  }
  const [first, second] = runs;
  assert.equal(first[2].check_value, nb.msgCheckValue);
  assert.equal(first[2].check_none, nb.msgCheckNone);
  assert.equal(first[2].check_shape, nb.msgCheckShape);
  assert.match(first[2].check_value, /^`\{call\}` skulle gi \{expected\}, men ga \{got\}\.$/);
  assert.deepEqual(first[3], { check: true });
  assert.deepEqual(second[3], { check: false });
});

test('only the formula in a hint goes to the renderer', async t => {
  const {w, dom} = page(exercises());
  t.after(() => dom.window.close());
  w.exerciseWorker = Promise.resolve(fakeInterpreter({hint: {passed: false, message: '<img> Use $x^2$', mathHint: true}}));
  w.eval(source);
  let formulas;
  w.CTMAssets.typeset = async nodes => { formulas = [...nodes].map(n => n.dataset.tex); };
  await until(() => w.document.querySelector('.py-exercise-check'));
  await tick(20);
  w.document.querySelector('.py-exercise-check').click();
  await until(() => formulas);
  assert.deepEqual(formulas, ['x^2']);
  assert.equal(w.document.querySelector('.py-exercise-hint img'), null);
});
