// The Python packages an exercise needs arrive in the page's start stage, before the first Check
// (ctm-libs' page list: the starter code and the tests of every exercise are read when the page is
// rendered). Chromium with real Pyodide, rendered by Quarto; see preload-harness.mjs for what it needs.
//
//   CTM_LIBS_EXTENSION=<ctm-libs>/_extensions/ctm-libs node tests/browser/preload.mjs [name ...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from './preload-harness.mjs';

if (!process.env.CTM_LIBS_EXTENSION) throw new Error('CTM_LIBS_EXTENSION: the ctm-libs _extensions/ctm-libs folder to test with');
// Review builds name a ctm-libs with the page's package list; the pinned ctm-libs of the main branch may not have it yet.
if (!fs.existsSync(path.join(H.LIBS, 'lua/python.lua'))) { console.log('skipped: this ctm-libs has no page package list (ctm.python, API level 4)'); process.exit(0); }
const only = process.argv.slice(2);
const packages = await H.lockPackages();
const names = list => Object.keys(H.closure(packages, list)).sort();
const fetched = handle => Object.keys(H.fetchedPackages(handle.log, packages)).sort();

const exercise = (label, code) => '\n' + H.fence + '{py-exercise}\n#| label: ' + label + '\n' + code + '\n' + H.fence + '\n';
const PAGES = {
  'none': '---\ntitle: t\n---\n' + exercise('add', 'def add(a, b):\n    return a + b\n## TESTS ##\nassert add(1, 2) == 3'),
  'numpy': '---\ntitle: t\n---\n' + exercise('total', 'import numpy as np\ndef total(values):\n    return int(np.sum(values))\n## TESTS ##\nassert total([1, 2, 3]) == 6'),
  'tests-import': '---\ntitle: t\n---\n' + exercise('mean', 'def mean(values):\n    return sum(values) / len(values)\n## TESTS ##\nimport numpy as np\nassert mean([1, 2, 3]) == np.mean([1, 2, 3])'),
  'two': '---\ntitle: t\n---\n' + exercise('a', 'import numpy as np\ndef f():\n    return int(np.ones(3).sum())\n## TESTS ##\nassert f() == 3')
    + exercise('b', 'from scipy import stats\ndef g():\n    return float(stats.norm.cdf(0))\n## TESTS ##\nassert g() == 0.5')
};
const failures = [];
const results = [];
async function check(name, fn) {
  if (only.length && !only.some(o => name.startsWith(o))) return;
  try { await fn(); console.log('ok   ' + name); } catch (error) { failures.push(name); console.log('FAIL ' + name + '\n' + (error.stack || error)); }
}

const cdn = await H.serveCdn();
const dir = H.renderProject(Object.fromEntries(Object.entries(PAGES).map(([name, text]) => [name + '.qmd', text])),
  {components: {'py-exercise': path.join(H.ROOT, '_extensions/py-exercise')}});
H.renderQuarto(dir);
const site = await H.serve(dir);
const browser = await H.launch(cdn);
console.log('browser: chromium ' + browser.version() + '; Pyodide ' + H.VERSION);

// The page until the worker's start stage is over (the exercises' buttons are there from the start).
async function started(name) {
  const handle = await H.open(browser, site.base, name + '.html');
  await handle.page.waitForSelector('.py-exercise-check');
  await handle.page.evaluate(async () => { const py = await MathExerciseRuntime.ensurePyodide(); await py.whenSetup; });
  handle.ready = handle.elapsed();
  handle.atStart = fetched(handle);
  results.push({label: name, ready: handle.ready, requests: handle.log.requests.length, bytes: H.totalBytes(handle.log),
    packages: handle.atStart.length, packageBytes: H.sum(Object.values(H.fetchedPackages(handle.log, packages)))});
  return handle;
}
async function checkExercise(handle, index = 0) {
  const at = handle.log.requests.length;
  await handle.page.evaluate(i => document.querySelectorAll('.py-exercise-check')[i].click(), index);
  await handle.page.waitForSelector('.py-exercise-cell:nth-of-type(' + (index + 1) + ') .py-exercise-all-passed, .py-exercise-all-passed', {timeout: 120000});
  await handle.page.waitForTimeout(300);
  return handle.log.requests.slice(at).filter(r => Object.values(packages).some(p => p.file_name === r.name)).map(r => r.name);
}
const once = async handle => {
  for (const [name, bytes] of Object.entries(H.fetchedPackages(handle.log, packages))) {
    const entry = Object.values(packages).find(p => p.name.toLowerCase().replace(/[-_.]+/g, '-') === name);
    assert.ok(bytes <= (await H.pyodideFile(entry.file_name)).length, name + ' was fetched more than once');
  }
};

await check('an exercise without imports: no package is fetched, the Check passes', async () => {
  const h = await started('none');
  assert.deepEqual(h.atStart, []);
  await checkExercise(h);
  assert.deepEqual(fetched(h), []);
  assert.deepEqual(h.log.errors, []);
  await h.context.close();
});

await check('numpy in the starter code arrives in the start stage, before the first Check; the Check fetches nothing', async () => {
  const h = await started('numpy');
  assert.deepEqual(h.atStart, names(['numpy']));
  const late = await checkExercise(h);
  assert.deepEqual(late, [], 'the Check needed no download');
  assert.deepEqual(h.log.errors, []);
  await once(h); await h.context.close();
});

await check('numpy in the tests arrives in the start stage as well', async () => {
  const h = await started('tests-import');
  assert.deepEqual(h.atStart, names(['numpy']));
  assert.deepEqual(await checkExercise(h), []);
  await once(h); await h.context.close();
});

await check('two exercises: the union of their packages arrives once, before either Check', async () => {
  const h = await started('two');
  assert.deepEqual(h.atStart, names(['numpy', 'scipy']));
  assert.deepEqual(await checkExercise(h, 0), []);
  assert.deepEqual(await checkExercise(h, 1), []);
  await once(h); await h.context.close();
});

await browser.close();
site.server.close(); cdn.server.close();
fs.rmSync(dir, {recursive: true, force: true});
const mb = bytes => (bytes / 1e6).toFixed(2) + ' MB';
console.log('\n' + 'page'.padEnd(16) + 'requests'.padStart(9) + 'all bytes'.padStart(12) + 'packages'.padStart(10) + 'pkg bytes'.padStart(12) + 'ready'.padStart(9));
for (const r of results) console.log(r.label.padEnd(16) + String(r.requests).padStart(9) + mb(r.bytes).padStart(12) + String(r.packages).padStart(10) + mb(r.packageBytes).padStart(12) + (r.ready + ' ms').padStart(9));
if (failures.length) { console.log('\nFailed: ' + failures.join('; ')); process.exit(1); }
