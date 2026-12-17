// The short result of a check is spoken once, by a polite live region (role="status"). Chromium with real Pyodide,
// rendered by Quarto; see preload-harness.mjs for what it needs. The detailed result is not a live region.
//
//   CTM_LIBS_EXTENSION=<ctm-libs>/_extensions/ctm-libs node tests/browser/status.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from './preload-harness.mjs';

if (!process.env.CTM_LIBS_EXTENSION) throw new Error('CTM_LIBS_EXTENSION: the ctm-libs _extensions/ctm-libs folder to test with');
const exercise = (label, code) => '\n' + H.fence + '{py-exercise}\n#| label: ' + label + '\n' + code + '\n' + H.fence + '\n';
const PAGE = '---\ntitle: t\n---\n'
  + exercise('three', 'def add(a, b):\n    return a + b\n## TESTS ##\nassert add(1, 2) == 3\nassert add(0, 0) == 0\nassert add(2, 2) == 4')
  + exercise('broken', 'def f():\n    return 1 +\n## TESTS ##\nassert f() == 1');
const failures = [];
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); } catch (error) { failures.push(name); console.log('FAIL ' + name + '\n' + (error.stack || error)); }
}

const cdn = await H.serveCdn();
const dir = H.renderProject({'status.qmd': PAGE}, {components: {'py-exercise': path.join(H.ROOT, '_extensions/py-exercise')}});
H.renderQuarto(dir);
const site = await H.serve(dir);
const browser = await H.launch(cdn);

async function started() {
  const handle = await H.open(browser, site.base, 'status.html');
  await handle.page.waitForSelector('.py-exercise-check');
  await handle.page.waitForFunction(() => !!globalThis.CTMPyExercisePreloaded);
  await handle.page.evaluate(() => globalThis.CTMPyExercisePreloaded);
  // Every text a status region takes, in order.
  await handle.page.evaluate(() => {
    globalThis.__spoken = [];
    document.querySelectorAll('.py-exercise-status').forEach((region, index) => {
      new MutationObserver(() => { if (region.textContent) globalThis.__spoken.push(index + ': ' + region.textContent); })
        .observe(region, {childList: true, characterData: true, subtree: true});
    });
  });
  return handle;
}

await check('the status region is a polite live region, and the detailed result is not', async () => {
  const h = await started();
  const regions = h.page.locator('.py-exercise-status');
  assert.equal(await regions.count(), 2);
  assert.equal(await regions.first().getAttribute('role'), 'status');
  assert.equal(await regions.first().getAttribute('aria-live'), 'polite');
  assert.equal(await regions.first().getAttribute('aria-atomic'), 'true');
  assert.equal(await h.page.locator('.py-exercise-result').first().getAttribute('aria-live'), null);
  assert.equal(await h.page.locator('.py-exercise-result').first().getAttribute('role'), null);
  await h.context.close();
});

await check('one short result per check: all passed, then an edit and a check that fails some tests, then a code error', async () => {
  const h = await started();
  const spoken = () => h.page.evaluate(() => globalThis.__spoken);
  const region = h.page.locator('.py-exercise-status').first();
  await h.page.evaluate(() => document.querySelectorAll('.py-exercise-check')[0].click());
  await h.page.waitForFunction(() => document.querySelector('.py-exercise-status').textContent !== '', null, {timeout: 120000});
  assert.equal(await region.textContent(), 'All 3 tests passed!');
  assert.deepEqual(await spoken(), ['0: All 3 tests passed!']);
  // Break the code: the next check speaks one new result, not one per test.
  await h.page.evaluate(() => { const model = globalThis.monaco.editor.getModels()[0]; model.setValue(model.getValue().replace('a + b', 'a - b')); });
  assert.equal(await region.textContent(), '', 'an edit empties the old result');
  await h.page.evaluate(() => document.querySelectorAll('.py-exercise-check')[0].click());
  await h.page.waitForFunction(() => document.querySelector('.py-exercise-status').textContent !== '', null, {timeout: 120000});
  assert.equal(await region.textContent(), '1 of 3 tests passed');
  assert.deepEqual(await spoken(), ['0: All 3 tests passed!', '0: 1 of 3 tests passed']);
  // A code error is spoken as the short error header; the traceback stays in the detailed result.
  await h.page.evaluate(() => document.querySelectorAll('.py-exercise-check')[1].click());
  await h.page.waitForFunction(() => document.querySelectorAll('.py-exercise-status')[1].textContent !== '', null, {timeout: 120000});
  assert.equal(await h.page.locator('.py-exercise-status').nth(1).textContent(), 'Error in code');
  assert.equal((await spoken()).filter(text => text.startsWith('1: ')).length, 1);
  assert.deepEqual(h.log.errors, []);
  await h.context.close();
});

await check('Shift+Enter, Ctrl+Enter and Meta+Enter in the real editor each run one check', async () => {
  const h = await started();
  const spoken = () => h.page.evaluate(() => globalThis.__spoken);
  const typing = h.page.locator('.py-exercise-cell').first().locator('.monaco-editor textarea').first();
  assert.equal(await typing.getAttribute('aria-keyshortcuts'), 'Shift+Enter Control+Enter Meta+Enter');
  for (const [index, key] of ['Control+Enter', 'Meta+Enter', 'Shift+Enter'].entries()) {
    await typing.focus();
    await h.page.keyboard.press(key);
    await h.page.waitForFunction(n => globalThis.__spoken.filter(text => text.startsWith('0: ')).length >= n, index + 1, {timeout: 120000});
    await h.page.waitForTimeout(500);
    assert.equal((await spoken()).filter(text => text.startsWith('0: ')).length, index + 1, key + ' ran one check');
  }
  await h.context.close();
});

await browser.close();
site.server.close(); cdn.server.close();
fs.rmSync(dir, {recursive: true, force: true});
if (failures.length) { console.log('\nFailed: ' + failures.join('; ')); process.exit(1); }
