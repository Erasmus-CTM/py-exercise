// Hidden `## RIGHT ##` and `## WRONG ##` sections: run at render time, never in the page
// (needs Quarto and Python; skipped otherwise).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { install, renderEnv } = require('./helpers/ctm-libs.cjs');

const quarto = process.env.QUARTO_BIN || 'quarto';
const python = process.env.QUARTO_PYTHON || 'python3';
const skip = spawnSync(quarto, ['--version']).error || spawnSync(python, ['--version']).error ? 'Quarto and Python required' : false;
const numpyInstalled = spawnSync(python, ['-c', 'import numpy']).status === 0;

const block = (code, options = '') => '```{.py-exercise}\n#| label: add\n' + options + code + '\n```\n';
const STARTER = 'def add(a, b):\n    pass\n## TESTS ##\nassert add(1, 2) == 3\nassert add(0, 0) == 0\n';
const RIGHT = '## RIGHT ##\ndef add(a, b):\n    return a + b\n';
const WRONG_SUB = '## WRONG ##\ndef add(a, b):\n    return a - b\n';
const WRONG_CONST = '## WRONG ##\ndef add(a, b):\n    return 3\n';
const WRONG_PASSING = '## WRONG ##\ndef add(a, b):\n    return a + b + 0\n';

function render(body, { env = {}, format = 'html' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-exercise-checks-'));
  fs.cpSync(path.join(__dirname, '../_extensions/py-exercise'), path.join(dir, '_extensions/py-exercise'), { recursive: true });
  install(dir);
  fs.writeFileSync(path.join(dir, 'page.qmd'), '---\nformat: ' + format + '\nfilters: [py-exercise]\n---\n\n' + body);
  const r = spawnSync(quarto, ['render', 'page.qmd'], { cwd: dir, env: { ...renderEnv, ...env }, encoding: 'utf8', timeout: 120000 });
  const out = fs.readdirSync(dir).find(name => /^page\.(html|md)$/.test(name));
  const output = out ? fs.readFileSync(path.join(dir, out), 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...r, output };
}

test('an exercise whose model answer passes and whose mistakes fail renders, and the sections are not in the page', { skip }, () => {
  const r = render(block(STARTER + RIGHT + WRONG_SUB + WRONG_CONST));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /py-exercise-cell/);
  assert.match(r.output, /assert add\(0, 0\) == 0/);
  assert.doesNotMatch(r.output, /RIGHT|WRONG|return a \+ b|return a - b|return 3/);
});

test('without the sections nothing changes: no Python is needed', { skip }, () => {
  const r = render(block(STARTER), { env: { QUARTO_PYTHON: '/nonexistent/python'} });
  assert.equal(r.status, 0, r.stderr);
});

test('a model answer that fails a test stops the render and names the test', { skip }, () => {
  const r = render(block(STARTER + '## RIGHT ##\ndef add(a, b):\n    return a * b\n'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /add: the model answer \(## RIGHT ##\) fails test 1/);
  assert.equal(r.output, '');
});

test('a model answer that a rule of the exercise blocks stops the render', { skip }, () => {
  const r = render(block(STARTER + '## RIGHT ##\ndef add(a, b):\n    return sum([a, b])\n', '#| forbidden-keywords: sum\n'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /the model answer \(## RIGHT ##\) is blocked by a rule/);
});

test('a typical mistake that passes all tests stops the render', { skip }, () => {
  const r = render(block(STARTER + RIGHT + WRONG_SUB + WRONG_PASSING));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /typical mistake 2 \(## WRONG ##\) passes all tests/);
  assert.doesNotMatch(r.stderr, /typical mistake 1/);
});

test('the markers go after ## TESTS ##: an answer before it or in a block without it stops the render', { skip }, () => {
  let r = render(block('def add(a, b):\n    pass\n' + RIGHT));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /go after `## TESTS ##`/);
  r = render(block('def add(a, b):\n    pass\n' + RIGHT + '## TESTS ##\nassert add(1, 2) == 3\n'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not before it/);
});

test('exercises that import numpy are skipped with a note when numpy is not installed', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-exercise-nonumpy-'));
  fs.writeFileSync(path.join(dir, 'sitecustomize.py'), "import sys\nsys.modules['numpy'] = None\n");
  const body = block('import numpy as np\ndef total(v):\n    pass\n## TESTS ##\nassert total([1, 2]) == 3\n'
    + '## RIGHT ##\nimport numpy as np\ndef total(v):\n    return 99\n');
  const r = render(body, { env: { PYTHONPATH: dir } });
  fs.rmSync(path.join(dir, 'sitecustomize.py'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr + r.stdout, /add: the model answer and typical mistakes were not run, because numpy is not installed/);
  assert.doesNotMatch(r.output, /return 99/);
});

test('exercises that import numpy are run when numpy is installed', { skip: skip || (!numpyInstalled && 'numpy not installed') }, () => {
  const exercise = right => block('import numpy as np\ndef total(v):\n    pass\n## TESTS ##\nassert total([1, 2]) == 3\n'
    + '## RIGHT ##\nimport numpy as np\ndef total(v):\n    return ' + right + '\n');
  assert.equal(render(exercise('int(np.sum(v))')).status, 0);
  const r = render(exercise('99'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /fails test 1/);
});

test('other formats print the block without the hidden sections', { skip }, () => {
  const r = render(block(STARTER + RIGHT + WRONG_SUB), { format: 'gfm' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /assert add\(0, 0\) == 0/);
  assert.doesNotMatch(r.output, /RIGHT|WRONG|return a \+ b|return a - b/);
});
