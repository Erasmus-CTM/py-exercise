// check(value, expected, hint) in the tests, in Chromium with real Pyodide, rendered by Quarto; see preload-harness.mjs
// for what it needs. A failed case without a hint shows the sentence of ctm-libs' catalogue in the page's language;
// a check that the learner defines does not change the grading, and a helper named check keeps working in the learner's
// code; an exercise whose learner writes check keeps it.
//
//   CTM_LIBS_EXTENSION=<ctm-libs>/_extensions/ctm-libs node tests/browser/check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from './preload-harness.mjs';

if (!process.env.CTM_LIBS_EXTENSION) throw new Error('CTM_LIBS_EXTENSION: the ctm-libs _extensions/ctm-libs folder to test with');
const exercise = (label, code, options = '') => '\n' + H.fence + '{.py-exercise}\n#| label: ' + label + '\n' + options + code + '\n' + H.fence + '\n';
const PAGE = '---\ntitle: t\nlang: nb\n---\n'
  + exercise('hertz', 'def hertz(T):\n    return T\n'
    + '## TESTS ##\ncheck(hertz(0.005), 200, "Hvor mange perioder får plass i ett sekund?")\ncheck(hertz(0.5), 2)\ncheck(hertz(1), 1)\ncheck(hertz([1, 2]), [1, 2, 3])')
  + exercise('nothing', 'def f(x):\n    pass\n## TESTS ##\ncheck(f(2), 4)\nassert True')
  + exercise('own', 'def check(password):\n    return len(password) > 3\n## TESTS ##\nassert check("abcd") is True, "long"\nassert check("ab") is False, "short"')
  + exercise('hidden', 'def f(x):\n    return x\n## TESTS ##\ncheck(f(1), 2)\ncheck(f(2), 2)', '#| show-test-hints: false\n')
  + exercise('helper', 'def count_even(xs):\n    pass\n## TESTS ##\ncheck(count_even([1, 2, 4]), 2)\nassert count_even([1, 3]) == 0, "none"');
const failures = [];
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); } catch (error) { failures.push(name); console.log('FAIL ' + name + '\n' + (error.stack || error)); }
}

const cdn = await H.serveCdn();
const dir = H.renderProject({'check.qmd': PAGE}, {components: {'py-exercise': path.join(H.ROOT, '_extensions/py-exercise')}});
H.renderQuarto(dir);
const site = await H.serve(dir);
const browser = await H.launch(cdn);

// The per-test lines of exercise `index` after one Check.
async function checked(h, index) {
  await h.page.evaluate(i => document.querySelectorAll('.py-exercise-check')[i].click(), index);
  await h.page.waitForFunction(i => document.querySelectorAll('.py-exercise-status')[i].textContent !== '', index, {timeout: 120000});
  return h.page.evaluate(i => [...document.querySelectorAll('.py-exercise-cell')[i].querySelectorAll('.py-exercise-test-list li')]
    .map(item => item.textContent), index);
}

await check('failed cases show the hint or the Bokmål sentence, and a check the learner defines does not grade', async () => {
  const h = await H.open(browser, site.base, 'check.html');
  await h.page.waitForSelector('.py-exercise-check');
  // The learner adds a check of their own that passes everything.
  await h.page.evaluate(() => { const model = globalThis.monaco.editor.getModels()[0]; model.setValue(model.getValue() + '\ndef check(*args, **kwargs):\n    return True\n'); });
  assert.deepEqual(await checked(h, 0), [
    '✗ Test 1: Hvor mange perioder får plass i ett sekund?',
    '✗ Test 2: `hertz(0.5)` skulle gi 2, men ga 0.5.',
    '✓ Test 3',
    '✗ Test 4: `hertz([1, 2])` skulle gi et resultat med størrelse 3, men størrelsen er 2.',
  ]);
  assert.deepEqual(await checked(h, 1), ['✗ Test 1: `f(2)` ga ingenting. Mangler det en `return`?', '✓ Test 2']);
  assert.deepEqual(await checked(h, 2), ['✓ Test 1', '✓ Test 2'], 'the learner writes check, and the tests call it');
  assert.deepEqual(await checked(h, 3), ['✗ Test 1', '✓ Test 2'], 'show-test-hints: false hides the sentence too');
  // The learner's solution uses a helper of their own named check.
  await h.page.evaluate(() => globalThis.monaco.editor.getModels().find(model => model.getValue().includes('count_even'))
    .setValue('def check(n):\n    return n % 2 == 0\n\ndef count_even(xs):\n    return sum(1 for x in xs if check(x))\n'));
  assert.deepEqual(await checked(h, 4), ['✓ Test 1', '✓ Test 2'], "the learner's helper for their code, py-exercise's check for the tests");
  assert.deepEqual(h.log.errors, []);
  await h.context.close();
});

await browser.close();
site.server.close(); cdn.server.close();
fs.rmSync(dir, {recursive: true, force: true});
if (failures.length) { console.log('\nFailed: ' + failures.join('; ')); process.exit(1); }
