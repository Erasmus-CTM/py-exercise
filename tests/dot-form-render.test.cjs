// An exercise is written ```{.py-exercise} (dot form) or ```{py-exercise} (the older form): the same cell either way.
//
// The older form gives Quarto the language class "{py-exercise}"; Quarto 1.8 leaves such a block for filters. Newer Quarto
// reads the name up to the hyphen as a language (`py`) and sends the page to Jupyter. The dot form is a class, not a language,
// so every Quarto leaves it for the filter. These tests render the same exercises in both forms and compare the cells.
//
// QUARTO_BIN (default quarto) renders both forms. CTM_QUARTO_NEWER, the path of a newer Quarto, also renders the dot form there
// with no `engine:` in the page and a Python that has no Jupyter, as a teacher's machine without Jupyter would; that test is
// skipped without it (CI sets it).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const { install, renderEnv } = require('./helpers/ctm-libs.cjs');

const quarto = process.env.QUARTO_BIN || 'quarto';
const skip = spawnSync(quarto, ['--version']).error ? 'Quarto required' : false;
const fence = '```';
const exercises = [
  '#| label: add\n#| caption: Addition\n#| task: Return the sum.\ndef add(a, b):\n    pass\n## TESTS ##\nassert add(1, 2) == 3\nassert add(0, 0) == 0\n',
  '#| label: forbidden\n#| forbidden-imports: os, sys\n#| forbidden-keywords: sorted\nvalues = [3, 1, 2]\n## TESTS ##\nassert values\n',
  '#| label: plain\nprint("hello")\n',
];
const body = (open, attributes = '') => exercises.map(text => fence + open.replace('}', attributes + '}') + '\n' + text + fence).join('\n\n') + '\n';
const page = (blocks, engine) => '---\n' + (engine ? 'engine: markdown\n' : '') + 'title: Dot form\nformat: html\nfilters: [py-exercise]\n---\n\n' + blocks;

function renderCells(source, bin, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-exercise-dot-'));
  try {
    fs.cpSync(path.join(__dirname, '../_extensions/py-exercise'), path.join(dir, '_extensions/py-exercise'), { recursive: true });
    install(dir);
    fs.writeFileSync(path.join(dir, 'page.qmd'), source);
    const r = spawnSync(bin, ['render', 'page.qmd'], { cwd: dir, env: { ...renderEnv, ...env }, encoding: 'utf8', timeout: 180000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const dom = new JSDOM(fs.readFileSync(path.join(dir, 'page.html'), 'utf8'));
    try {
      const doc = dom.window.document;
      // The scripts and styles the filter adds for the page (name and content hash), not Quarto's own.
      const files = [...doc.querySelectorAll('script[src],link[href]')]
        .map(el => el.getAttribute('src') || el.getAttribute('href')).filter(url => /quarto-contrib\//.test(url)).sort();
      return { cells: [...doc.querySelectorAll('.py-exercise-cell')].map(canon), files };
    } finally { dom.window.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// A canonical text of an element: attributes in name order (the filter writes them in no fixed order), children in order.
function canon(node) {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.nodeType !== 1) return '';
  const attributes = [...node.attributes].map(a => a.name + '=' + JSON.stringify(a.value)).sort().join(' ');
  return '<' + node.localName + (attributes ? ' ' + attributes : '') + '>' + [...node.childNodes].map(canon).join('') + '</' + node.localName + '>';
}

test('the dot form renders the same cells as the older form', { skip }, () => {
  const old = renderCells(page(body('{py-exercise}'), true), quarto);
  const dot = renderCells(page(body('{.py-exercise}'), false), quarto);
  assert.equal(old.cells.length, exercises.length, 'the older form renders its exercises');
  assert.equal(dot.cells.length, exercises.length, 'the dot form renders its exercises');
  assert.deepEqual(dot.cells, old.cells);
  assert.deepEqual(dot.files, old.files);
});

test('attributes on the opening line of a dot-form block change nothing when the options say the same', { skip }, () => {
  // Options are the `#|` lines; an id or key=value on the fence line is not an option.
  const plain = renderCells(page(body('{.py-exercise}'), false), quarto);
  const withAttributes = renderCells(page(body('{.py-exercise}', ' #fenceid key=value'), false), quarto);
  assert.equal(withAttributes.cells.length, exercises.length, 'the exercises render');
  assert.deepEqual(withAttributes.cells, plain.cells);
});

test('a dot-form block of another class is not an exercise', { skip }, () => {
  const r = renderCells(page('```{.python}\nprint(1)\n```\n\nNo exercise here.\n', false), quarto);
  assert.equal(r.cells.length, 0);
});

test('newer Quarto renders dot-form blocks with no engine setting and no Jupyter, to the same cells',
  { skip: skip || (!process.env.CTM_QUARTO_NEWER && 'CTM_QUARTO_NEWER (the path of a newer Quarto) is not set') }, () => {
    // A Python with no packages at all: a page that Quarto sent to Jupyter would fail to render.
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'ctm-bare-python-'));
    try {
      const made = spawnSync(process.env.CTM_PYTHON || 'python3', ['-m', 'venv', '--without-pip', path.join(bare, 'venv')], { encoding: 'utf8' });
      assert.equal(made.status, 0, made.stderr);
      const env = { QUARTO_PYTHON: path.join(bare, 'venv', 'bin', 'python') };
      const reference = renderCells(page(body('{py-exercise}'), true), quarto);
      const newer = renderCells(page(body('{.py-exercise}'), false), process.env.CTM_QUARTO_NEWER, env);
      assert.equal(newer.cells.length, exercises.length);
      assert.deepEqual(newer.cells, reference.cells);
      assert.deepEqual(newer.files, reference.files);
    } finally { fs.rmSync(bare, { recursive: true, force: true }); }
  });

// The source panel of a page with one block: its first line (the opening it shows) and the number of exercise cells. Without
// py-exercise in the filters (a JSXGraph block) ctm-libs is not needed and only the panel filter runs.
function panelOpening(open, { exercise = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-exercise-panel-'));
  try {
    if (exercise) {
      fs.cpSync(path.join(__dirname, '../_extensions/py-exercise'), path.join(dir, '_extensions/py-exercise'), { recursive: true });
      install(dir);
    }
    fs.mkdirSync(path.join(dir, '_filters'));
    fs.cpSync(path.join(__dirname, '../_filters/example-source.lua'), path.join(dir, '_filters/example-source.lua'));
    fs.writeFileSync(path.join(dir, 'page.qmd'), '---\n' + (open === '{py-exercise}' ? 'engine: markdown\n' : '') +
      'format: html\nfilters: [_filters/example-source.lua' + (exercise ? ', py-exercise' : '') + ']\n---\n\n' + fence + open +
      '\n' + (exercise ? '#| label: panel\nprint("hi")' : 'var board = 1;') + '\n' + fence + '\n');
    const r = spawnSync(quarto, ['render', 'page.qmd'], { cwd: dir, env: renderEnv, encoding: 'utf8', timeout: 180000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const dom = new JSDOM(fs.readFileSync(path.join(dir, 'page.html'), 'utf8'));
    try {
      const doc = dom.window.document;
      return { cells: doc.querySelectorAll('.py-exercise-cell').length,
        opening: doc.querySelector('details.math-example-source code').textContent.split('\n')[0] };
    } finally { dom.window.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// The id, classes and attributes Pandoc reads from a fence line.
function fenceAttributes(line) {
  const r = spawnSync(quarto, ['pandoc', '-f', 'markdown', '-t', 'json'], { input: line + '\nx\n' + fence + '\n', encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const [block] = JSON.parse(r.stdout).blocks;
  assert.equal(block.t, 'CodeBlock', line);
  return block.c[0];
}

for (const [open, shown] of [['{.py-exercise}', '```{.py-exercise}'], ['{py-exercise}', '```{py-exercise}'],
  ['{#t1 .py-exercise .extra key="v"}', '```{#t1 .py-exercise .extra key="v"}'],
  // A value with a backslash, quotes and a backslash at its end, written as Pandoc reads it: a\b "q" C:\Kurs\
  ['{#t1 .py-exercise key="a\\\\b \\"q\\" C:\\\\Kurs\\\\"}', '```{#t1 .py-exercise key="a\\\\b \\"q\\" C:\\\\Kurs\\\\"}']]) {
  test(`the example source panel shows the opening the author wrote (${open})`, { skip }, () => {
    const panel = panelOpening(open);
    assert.equal(panel.cells, 1);
    assert.equal(panel.opening, shown);
  });
}

test('an attribute value with backslashes and quotes is shown so that it reads back the same', { skip }, () => {
  // `\alpha` (a TeX label) and a path that ends in a backslash, as an author might write them; the panel may escape more
  // than the author did, but Pandoc must read the shown line back to the same attributes, and the fence line must not break.
  for (const [open, exercise] of [['{.py-exercise tex="\\alpha" path="C:\\Kurs\\\\" say="\\"hi\\""}', true],
    ['{.jsxgraph #board label="\\beta" dir="D:\\\\"}', false]]) {
    const panel = panelOpening(open, { exercise });
    assert.ok(panel.opening.startsWith(fence + '{') && panel.opening.endsWith('}'), panel.opening);
    const [id, classes, attributes] = fenceAttributes(panel.opening);
    const [wantId, wantClasses, wantAttributes] = fenceAttributes(fence + open);
    assert.deepEqual([id, classes], [wantId, wantClasses], panel.opening);
    assert.deepEqual(new Map(attributes), new Map(wantAttributes), panel.opening);
  }
});
