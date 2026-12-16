// An `#|` option that options.yml does not list (a misspelling such as `forbiden-imports`) is reported as a Quarto warning, which
// `ctm-assessment: strict: true` turns into a stop; before, the exercise was built without the option and nothing said so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { install, renderEnv } = require('./helpers/ctm-libs.cjs');

const quarto = process.env.QUARTO_BIN || 'quarto';
const skip = spawnSync(quarto, ['--version']).error ? 'Quarto required' : false;
const extension = path.join(__dirname, '..', '_extensions', 'py-exercise');
const fixture = path.join(__dirname, 'fixtures', 'option-names-probe.lua');

// Every `where: cell` key of options.yml, by a plain scan of the file (option-names.lua scans it the same way).
function listedCellKeys() {
  const keys = [];
  let key = null;
  for (const line of fs.readFileSync(path.join(extension, 'options.yml'), 'utf8').split('\n')) {
    const name = /^\s*-\s*key:\s*([\w-]+)\s*$/.exec(line);
    if (name) key = name[1];
    const where = /^\s+where:\s*(\w+)/.exec(line);
    if (where && key) { if (where[1] === 'cell') keys.push(key); key = null; }
  }
  return keys.sort();
}

function probe(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-option-names-'));
  try {
    const input = path.join(dir, 'input.md');
    fs.writeFileSync(input, 'x\n');
    const result = spawnSync(quarto, ['pandoc', input, '--from', 'markdown', '--to', 'plain', '--lua-filter', fixture], {
      env: { ...process.env, MATH_OPTION_NAMES: path.join(extension, 'option-names.lua'), MATH_OPTIONS_YML: path.join(extension, 'options.yml'),
        MATH_OPTION_KEYS: names.join(',') }, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split('\n').map(line => line.trim());
    return { unknown: lines.filter(line => !line.startsWith('keys:')), keys: lines.find(line => line.startsWith('keys:')).slice(5).split(',') };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('every cell option of options.yml is known, and a misspelling is named with the option it resembles', { skip }, () => {
  const listed = listedCellKeys();
  assert.ok(listed.length >= 10 && listed.includes('forbidden-imports') && listed.includes('feedback-context'));
  const { unknown, keys } = probe([...listed, 'forbiden-imports', 'learner_level', 'lable', 'zzzzzz']);
  assert.deepEqual(keys, listed);
  assert.deepEqual([...unknown].sort(), ['forbiden-imports|forbidden-imports', 'lable|label', 'learner_level|learner-level', 'zzzzzz|']);
});

function render(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-option-names-'));
  try {
    fs.cpSync(extension, path.join(dir, '_extensions/py-exercise'), { recursive: true });
    install(dir);
    fs.writeFileSync(path.join(dir, 'page.qmd'), '---\ntitle: Options\nformat: html\nfilters: [py-exercise]\n---\n\n' + source);
    const result = spawnSync(quarto, ['render', 'page.qmd'], { cwd: dir, env: renderEnv, encoding: 'utf8', timeout: 180000 });
    return { result, html: fs.existsSync(path.join(dir, 'page.html')) ? fs.readFileSync(path.join(dir, 'page.html'), 'utf8') : '' };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const fence = '```';
const exercise = options => `${fence}{.py-exercise}\n${options}\nx = 1\n## TESTS ##\nassert x == 1\n${fence}\n\n`;

test('rendering warns for each option that is not listed, and builds the exercise', { skip }, () => {
  const { result, html } = render(exercise('#| label: first\n#| forbiden-imports: os') + exercise('#| label: second\n#| forbidden-imports: os\n#| bogus: 1'));
  assert.equal(result.status, 0, result.stderr);
  const warnings = result.stderr.split('\n').filter(line => /is not an option of py-exercise/.test(line));
  assert.equal(warnings.length, 2, result.stderr);
  assert.match(warnings[0], /first: `#\| forbiden-imports` is not an option of py-exercise \(did you mean `forbidden-imports`\?\) and is ignored/);
  assert.match(warnings[1], /second: `#\| bogus` is not an option of py-exercise and is ignored/);
  assert.equal((html.match(/class="py-exercise-cell/g) || []).length, 2);
});

test('an exercise whose options are all listed renders without a warning', { skip }, () => {
  const { result } = render(exercise('#| label: a\n#| caption: A\n#| forbidden-imports: os\n#| show-test-hints: false\n#| feedback-context: none\n#| context: none'));
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /is not an option of py-exercise/);
});
