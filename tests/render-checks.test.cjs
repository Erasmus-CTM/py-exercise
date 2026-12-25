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

function render(body, { env = {}, format = 'html', file, metadata = '', filters = 'py-exercise' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-exercise-checks-'));
  fs.cpSync(path.join(__dirname, '../_extensions/py-exercise'), path.join(dir, '_extensions/py-exercise'), { recursive: true });
  install(dir);
  fs.writeFileSync(path.join(dir, 'page.qmd'), '---\nformat: ' + format + '\nfilters: [' + filters + ']\n' + metadata + '---\n\n' + body);
  const r = spawnSync(quarto, ['render', 'page.qmd'], { cwd: dir, env: { ...renderEnv, ...env }, encoding: 'utf8', timeout: 120000 });
  const out = fs.readdirSync(dir).find(name => /^page\.(html|md)$/.test(name));
  let output = out ? fs.readFileSync(path.join(dir, out), 'utf8') : '';
  if (file && r.status === 0) {
    output = /docx|epub/.test(file) ? spawnSync(python, ['-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nsys.stdout.reconfigure(encoding="utf-8")\n'
      + 'print("".join(z.read(n).decode("utf-8","replace") for n in z.namelist() if n.endswith(("xml","html"))))', path.join(dir, file)], { encoding: 'utf8' }).stdout
      : fs.readFileSync(path.join(dir, file), 'utf8');
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...r, output };
}

test('print reports misspelt settings and block options and enforces strict mode', {skip}, () => {
  const metadata = 'py-exercise:\n  show-tset-hints: true\n';
  const body = block(STARTER, '#| shwo-test-hints: true\n');
  const ordinary = render(body, {format: 'gfm', metadata});
  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.match(ordinary.stderr, /unknown option show-tset-hints/);
  assert.match(ordinary.stderr, /shwo-test-hints.*not an option/);
  const strict = render(body, {format: 'docx', metadata: metadata + 'ctm-assessment: {strict: true}\n',
    filters: 'py-exercise, _extensions/ctm-libs/ctm-libs-end.lua'});
  assert.notEqual(strict.status, 0, strict.stderr);
  assert.match(strict.stderr, /strict: true stops the render/);
  assert.match(strict.stderr, /gave 2 warnings/);
});

test('an exercise whose model answer passes and whose mistakes fail renders, and the sections are not in the page', { skip }, () => {
  const r = render(block(STARTER + RIGHT + WRONG_SUB + WRONG_CONST));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /py-exercise-cell/);
  assert.match(r.output, /assert add\(0, 0\) == 0/);
  assert.doesNotMatch(r.output, /RIGHT|WRONG|return a \+ b|return a - b|return 3/);
});

// A python3/python on PATH that records every start and fails, to show whether Python is started.
function fakePython() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-exercise-fakepy-'));
  const log = path.join(dir, 'calls.log');
  for (const name of ['python3', 'python', 'py']) {
    fs.writeFileSync(path.join(dir, name), '#!/bin/sh\necho "' + name + '" >> "' + log + '"\nexit 99\n', { mode: 0o755 });
  }
  return { dir, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
}

test('without the sections nothing changes: Python is never started', { skip }, () => {
  const fake = fakePython();
  const r = render(block(STARTER), { env: { PATH: fake.dir + path.delimiter + process.env.PATH, QUARTO_PYTHON: '' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fake.calls(), []);
  const withSections = render(block(STARTER + RIGHT), { env: { PATH: fake.dir + path.delimiter + process.env.PATH, QUARTO_PYTHON: '' } });
  assert.notEqual(withSections.status, 0, 'a Python that crashes stops the render');
  assert.match(withSections.stderr, /crashed/);
  assert.deepEqual(fake.calls(), ['python3'], 'a crash is not repeated under another Python');
});

test('a Python that is not installed is skipped for the next one', { skip }, () => {
  const r = render(block(STARTER + RIGHT + WRONG_SUB), { env: { QUARTO_PYTHON: '/nonexistent/python' } });
  assert.equal(r.status, 0, r.stderr);
});

test('a block text with trailing whitespace keeps the revision it had without the feature', { skip }, () => {
  const source = text => render(text).output.match(/data-ctm-source="([0-9a-f]+)"/)[1];
  assert.equal(source('```{.py-exercise}\n#| label: trailing-space\ndef f(x):\n    pass\n## TESTS ##\nassert f(1) == 2   \n```\n'), '51ee7b8f54c37720');
  assert.equal(source('```{.py-exercise}\n#| label: trailing-blank-line\ndef f(x):\n    pass\n## TESTS ##\nassert f(1) == 2\n    \n```\n'), 'ef2134f4e942f70a');
});

test('editing a model answer does not change the revision of the exercise', { skip }, () => {
  const source = text => render(text).output.match(/data-ctm-source="([0-9a-f]+)"/)[1];
  assert.equal(source(block(STARTER + RIGHT + WRONG_SUB)), source(block(STARTER + RIGHT.replace('a + b', 'b + a') + WRONG_SUB + WRONG_CONST)));
});

test('a line that looks like a section marker but is not one stops the render and is named', { skip }, () => {
  for (const marker of ['## WRONG 1 ##', '## RIGHT ANSWER ##', '### RIGHT ###', '## SOLUTION ##', '## RIGHT', '# RIGHT', '#RIGHT#', '## RIGHT ## model answer', '## RIGHT ##:', '## wrongs ##', '## MODEL', '## Mistake 2', '# RIGHT:', '# WRONG 1', '# RIGHTS', '# WRONG', '##\u00a0WRONG\u00a01\u00a0##']) {
    const r = render(block(STARTER + RIGHT + marker + '\ndef add(a, b):\n    return a - b\n'));
    assert.notEqual(r.status, 0, marker);
    assert.ok(r.stderr.includes('`' + marker + '`'), marker + ': ' + r.stderr);
    assert.equal(r.output, '', marker);
  }
});

test('a comment that is not meant as a marker is left alone, unless the block uses the sections', { skip }, () => {
  const note = '## note ##\n';
  let r = render(block(STARTER + note));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /## note ##/, 'an ordinary test line, as before');
  r = render(block(STARTER + '# wrong type raises TypeError\n# right angle\n# Answer: three\n'));
  assert.equal(r.status, 0, r.stderr);
  r = render(block(STARTER + '# wrong type raises TypeError\n' + RIGHT + WRONG_SUB));
  assert.equal(r.status, 0, r.stderr);
  r = render(block(STARTER + RIGHT + note + WRONG_SUB));
  assert.notEqual(r.status, 0, 'in a block with the sections every `## ... ##` line is held to the rule');
  assert.ok(r.stderr.includes('`## note ##`'), r.stderr);
});

test('a marker written with no-break spaces is a marker, not test code', { skip }, () => {
  const nb = '##\u00a0RIGHT\u00a0##\ndef add(a, b):\n    return a + b  # SECRET_MODEL\n';
  let r = render(block(STARTER + nb));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.output, /SECRET_MODEL/);
  r = render(block(STARTER + nb.replace('a + b', 'a * b')));
  assert.notEqual(r.status, 0, 'the model answer is checked');
  assert.match(r.stderr, /the model answer \(## RIGHT ##\) fails test 1/);
});

test('the same checks stop other formats, and they never print a misplaced answer', { skip }, () => {
  for (const code of ['def add(a, b):\n    pass\n' + RIGHT, STARTER + RIGHT + '## WRONG 1 ##\ndef add(a, b):\n    return 1\n']) {
    const r = render(block(code), { format: 'gfm' });
    assert.notEqual(r.status, 0);
    assert.equal(r.output, '');
  }
});

test('a typical mistake with an endless loop is stopped at the time limit', { skip }, () => {
  const loop = '## WRONG ##\ndef add(a, b):\n    while True:\n        pass\n';
  const r = render(block(STARTER + RIGHT + loop + WRONG_PASSING), { env: { PY_EXERCISE_CHECK_SECONDS: '3' } });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /typical mistake 2 \(## WRONG ##\) passes all tests/);
  assert.doesNotMatch(r.stderr, /typical mistake 1/);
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

test('other formats print the starter code only', { skip }, () => {
  const secret = '#| task: SECRET\n#| forbidden-keywords: SECRET\n';
  const tests = 'check(add(1, 2), 3, "SECRET")\n' + RIGHT + WRONG_SUB;
  const first = (block('def add(a, b):\n    pass\n## TESTS ##\n' + tests, secret)).replace('{.py-exercise}', '{.py-exercise #first}');
  const page = [first, block('x = 1\n##\u00a0Tests\u00a0##\n' + tests), block('## TESTS ##\n' + tests), block('y = 2\n## TESTS ##'), block('z = 3', secret),
    block('w = 4\n## TESTS ##\n' + tests, secret).replace('{.py-exercise}', '{py-exercise}')].join('\n');
  const r = render(page, { format: 'gfm' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.output, /SECRET|check|TESTS|Tests|RIGHT|WRONG|return|#\||label/);
  assert.deepEqual([...r.output.matchAll(/``` python\n([^]*?)```/g)].map(m => m[1].trim()), ['def add(a, b):\n    pass', 'x = 1', '', 'y = 2', 'z = 3', 'w = 4']);
});

test('a page whose first line is ## TESTS ##, or has a no-break space in it, does not show the tests as starter code', { skip }, () => {
  for (const code of ['## TESTS ##\nassert True\n', '##\u00a0TESTS\u00a0##\nassert True\n']) {
    const r = render(block(code));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.output, /"starter":""/);
    assert.match(r.output, /"tests":"assert True"/);
  }
});

test('a misspelt tests marker or opening line stops the render instead of showing the tests', { skip }, () => {
  for (const line of ['## TESTS', '## TEST ##', '### TESTS ###', '## TESTS: ##', '# TESTS']) {
    const r = render(block('x = 1\n' + line + '\ncheck(1, 1, "SECRET")'), { format: 'gfm' });
    assert.notEqual(r.status, 0, line);
    assert.ok(r.stderr.includes('`' + line + '`'), r.stderr);
  }
  for (const opening of ['{py-exercise #first}', '{ py-exercise }', '{py-exercise .foo a="b"}']) {
    const r = render(block('x = 1\n## TESTS ##\ncheck(1, 1, "SECRET")').replace('{.py-exercise}', opening), { format: 'gfm' });
    assert.notEqual(r.status, 0, opening);
    assert.match(r.stderr, /is not an exercise/);
  }
  const fine = render('Write `{py-exercise #first}` or not.\n\n' + block('# test\n# Tests the value of x\n## Test the function\nx = 1'), { format: 'gfm' });
  assert.equal(fine.status, 0, fine.stderr);
});

test('an option over several lines is reported and is not starter code', { skip }, () => {
  const body = block('x = 1\n## TESTS ##\ncheck(1, 1)', '#| task: >\n#|   SECRET text\n#|\n');
  for (const format of ['gfm', 'html']) {
    const r = render(body, { format });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /add: the line `#\|   SECRET text` is not/);
    assert.doesNotMatch(r.output, /SECRET/);
  }
});

test('a printed exercise can be linked to by its id', { skip }, () => {
  const r = render(block('x = 1').replace('{.py-exercise}', '{.py-exercise #first}') + '\nSee [it](#first).\n', { format: 'typst', file: 'page.pdf' });
  assert.equal(r.status, 0, r.stderr);
});

test('no test is in a LaTeX, Word, EPUB or notebook file', { skip }, () => {
  for (const [format, file] of [['latex', 'page.tex'], ['docx', 'page.docx'], ['epub', 'page.epub'], ['ipynb', 'page.ipynb']]) {
    const r = render(block('def add(a, b):\n    pass  # STARTER\n## TESTS ##\ncheck(add(1, 2), 3, "SECRET")\n' + RIGHT, '#| task: SECRET\n'), { format, file });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.output, /STARTER/, format);
    assert.doesNotMatch(r.output, /SECRET|TESTS/, format);
  }
});
