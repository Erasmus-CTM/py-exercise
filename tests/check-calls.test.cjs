// check(...) calls in the tests that cannot run stop the render (check-calls.lua): fewer than two values, a keyword
// that check() does not have, more than three values, or a number in the place of the hint. Needs Quarto.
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
const fixture = path.join(__dirname, 'fixtures', 'check-calls-probe.lua');

// check-calls.lua on each text: [{problems: [{call, problem}], defines, binds}].
function probe(texts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-check-calls-'));
  try {
    const input = path.join(dir, 'input.md');
    const cases = path.join(dir, 'cases.json');
    fs.writeFileSync(input, 'x\n');
    fs.writeFileSync(cases, JSON.stringify(texts));
    const result = spawnSync(quarto, ['pandoc', input, '--from', 'markdown', '--to', 'plain', '--lua-filter', fixture], {
      env: { ...process.env, PY_CHECK_CALLS: path.join(extension, 'check-calls.lua'), PY_CHECK_CASES: cases }, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr);
    // An empty Lua table is written as {}.
    return JSON.parse(result.stdout).map(item => ({ ...item, problems: Array.isArray(item.problems) ? item.problems : [] }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const FEWER = 'check() needs the value and the expected value, for example check(f(2), 4)';
const MORE = 'check() takes at most three values: the value, the expected value and a hint; write a tolerance as tol=0.001';
const keyword = name => 'check() has no keyword `' + name + '=` (its keywords are `hint=` and `tol=`)';
const number = text => 'the third value of check() is the hint, a text in quotes; write a tolerance as tol=' + text;

test('calls that run are accepted, whatever their values hold', { skip }, () => {
  const fine = [
    'check(hertz(0.005), 200, "Hvor mange perioder får plass i ett sekund?")\ncheck(hertz(0.5), 2)\ncheck(stegfunksjon([0, 1, 2]), [0, 1, 1], "Bruk >= i sammenligningen.")\n'
      + 'check(poler(1, 2), [-1+1j, -1-1j])\ncheck(gitter(2), [[0, 0], [0, 1]], tol=1e-6)\nassert erstatt("a") == "b", "An unusual test: a plain assert still works"',
    'check(f(x), 2, hint="h", tol=0.1)', 'check(value=f(1), expected=2)', 'check(f(a == 1), a <= 2)', 'check(f("a,b"), [1, (2, 3)])',
    'check(f(1), 2, f"{x}")', 'check(f(1), 2, r"\\d")', 'check(f(lambda x, y: x), 2)', 'check(f(1), -2)', 'check(f(1), 2, "hint", tol=-0.5)',
    'x = "check(f(1))"  # check(g())\ncheck(f(1), 1)', '"""\ncheck(f(1))\n"""\ncheck(f(1), 2)', "'''check(1)'''", 'obj.check(1)\nmycheck(1)\ncheck_x(2)\nøcheck(1)',
    'for x in range(3):\n    check(\n        f(x),\n        x,\n    )',
    // Values given with * or **, or a lambda among the values: not read here (Python reports a wrong call when it runs).
    'check(*pair)', 'check(**kw)', 'check(f(1), *rest)', 'check(lambda x, y: x, 2)',
    // Tests that define check themselves: theirs is called.
    'def check(a):\n    assert a\ncheck(1)',
    // Tests that use the name check for something of their own: such a call may be theirs.
    'def helper(check):\n    check(1)\nhelper(print)', 'for check in [print]:\n    check(1)', "with open('x') as check:\n    pass\ncheck(1)",
    'lambda check: check(1)', '[check(1) for check in [print]]', 'def helper():\n    def check(x):\n        pass\n    check(1)',
    'if True:\n    check = print\ncheck(1)', 'try:\n    pass\nexcept Exception as check:\n    check(1)',
    'check, other = print, 1\ncheck(1)', '(check, other) = (print, 1)\ncheck(1)', '[check] = [print]\ncheck(1)',
    'from helpers import square, check\ncheck(1)', 'import os, check\ncheck(1)', 'from helpers import (square,\n    check)\ncheck(1)',
    'match x:\n    case check:\n        check(1)', 'def f(x):\n    match x:\n        case [1, check]:\n            check(1)',
  ];
  for (const [index, result] of probe(fine).entries()) assert.deepEqual(result.problems, [], fine[index]);
});

test('each call that cannot run is named with what is wrong', { skip }, () => {
  const cases = [
    ['check(hertz(0.005))', [['check(hertz(0.005))', FEWER]]],
    ['check()', [['check()', FEWER]]],
    ['check(f(1),)', [['check(f(1),)', FEWER]]],
    ['check(value=f(1))', [['check(value=f(1))', FEWER]]],
    ['check(f(1), 2, tolerance=1e-6)', [['check(f(1), 2, tolerance=1e-6)', keyword('tolerance')]]],
    ['check(f(1), 2, tol=1e-6, extra=1)', [['check(f(1), 2, tol=1e-6, extra=1)', keyword('extra')]]],
    ['check(f(1), 2, "hint", 1e-6)', [['check(f(1), 2, "hint", 1e-6)', MORE]]],
    ['check(f(1), 2, 1e-6)', [['check(f(1), 2, 1e-6)', number('1e-6')]]],
    ['check(f(1), 2, -0.001)', [['check(f(1), 2, -0.001)', number('-0.001')]]],
    ['check(f(1), 2) ; check(g(1))', [['check(g(1))', FEWER]]],
    ['for x in range(3):\n    check(\n        f(x),\n    )', [['check(f(x),)', FEWER]]],
    ['def helper(x):\n    return check(x)', [['check(x)', FEWER]]],
    ['f = lambda: check(1)', [['check(1)', FEWER]]],
    // The call as written, on one line and without its comments.
    ['check(f(1),  # the value\n      )', [['check(f(1),)', FEWER]]],
    ['check(f(1), 2, # the hint\n  0.1)', [['check(f(1), 2, 0.1)', number('0.1')]]],
    ['check(f("#1"))', [['check(f("#1"))', FEWER]]],
    ['check(f(1), 2)\ncheck(f(2))\ncheck(f(3), 3, tolerance=1)', [['check(f(2))', FEWER], ['check(f(3), 3, tolerance=1)', keyword('tolerance')]]],
    // A long call is cut after 120 characters.
    ['check(f(1), ' + '0 + '.repeat(40) + '1, 7)', [['check(f(1), ' + '0 + '.repeat(26) + '0 +\u2026', number('7')]]],
  ];
  const results = probe(cases.map(([text]) => text));
  for (const [index, [text, expected]] of cases.entries()) {
    assert.deepEqual(results[index].problems.map(found => [found.call, found.problem]), expected, text);
  }
});

test('whether code defines its own top-level check', { skip }, () => {
  const cases = [['def check(pw):\n    return len(pw) > 3', true], ['async def check(x):\n    pass', true], ['class check:\n    pass', true],
    ['check = lambda x: x', true], ['check: int = 3', true], ['from helpers import check', true], ['import check', true],
    ['    def check(self):\n        pass', false], ['def f(x):\n    return check(x)', false], ['x = 1  # def check', false],
    ['s = "def check(x): pass"', false], ['check(f(1), 2)', false], ['x = check == 2', false]];
  const results = probe(cases.map(([text]) => text));
  for (const [index, [text, expected]] of cases.entries()) assert.equal(results[index].defines, expected, text);
});

function render(source, { format = 'html' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-check-calls-'));
  try {
    fs.cpSync(extension, path.join(dir, '_extensions/py-exercise'), { recursive: true });
    install(dir);
    fs.writeFileSync(path.join(dir, 'page.qmd'), '---\ntitle: Checks\nformat: ' + format + '\nfilters: [py-exercise]\n---\n\n' + source);
    const result = spawnSync(quarto, ['render', 'page.qmd'], { cwd: dir, env: renderEnv, encoding: 'utf8', timeout: 180000 });
    const out = fs.readdirSync(dir).find(name => /^page\.(html|md)$/.test(name));
    return { result, output: out ? fs.readFileSync(path.join(dir, out), 'utf8') : '' };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const fence = '```';
const exercise = (label, code) => `${fence}{.py-exercise}\n#| label: ${label}\n${code}\n${fence}\n\n`;

test('whether code uses the name check for something of its own anywhere', { skip }, () => {
  const cases = [['def check(pw):\n    return len(pw) > 3', true], ['def helper(check):\n    pass', true], ['def helper(x, *, check=None):\n    pass', true],
    ['async def helper(check):\n    pass', true], ['lambda check: 1', true], ['lambda x, check: 1', true], ['for i, check in pairs:\n    pass', true],
    ['[1 for check in xs]', true], ['[1 for (i, check) in xs]', true], ['with open("x") as check:\n    pass', true], ['import helpers as check', true],
    ['def f():\n    check = print', true], ['x = (check := 1)', true], ['def f():\n    global check', true], ['def f():\n    def check():\n        pass', true],
    ['def helper(x):\n    return check(x)', false], ['f(check=True)', false], ['lambda: check(1)', false], ['lambda x=check: x', false],
    ['for x in check(1):\n    pass', false], ['x = check == 2', false], ['class T(check):\n    pass', false], ['check(f(1), 2)', false],
    ['s = "for check in x"  # as check', false],
    ['check, other = print, 1', true], ['(check, other) = (print, 1)', true], ['[check] = [print]', true], ['first, *check = xs', true],
    ['import os, check', true], ['from helpers import square, check', true], ['from helpers import (square,\n    check)', true],
    ['match x:\n    case check:\n        pass', true], ['x = [check, 1]\ny = 2', false], ['print(check)\nx = 1', false], ['print(check); x = 1', false],
    ['assert f(check) == 1', false], ['f(check, x=1)', false], ['if f(check) == 1: x = 2', false], ['x = (check,\n     1)\ny = 2', false],
    ['check, \\\n    other = print, 1', true], ['x = check \\\n    + 1', false]];
  const results = probe(cases.map(([text]) => text));
  for (const [index, [text, expected]] of cases.entries()) assert.equal(results[index].binds, expected, text);
});

test('the render stops and names every call of the page that cannot run, with its exercise', { skip }, () => {
  const page = exercise('first', 'def f(x):\n    pass\n## TESTS ##\ncheck(f(1), 1)\ncheck(f(1))\ncheck(f(1), 2, tolerance=0.1)')
    + exercise('second', 'def f(x):\n    pass\n## TESTS ##\ncheck(f(1), 2, 0.001)');
  for (const format of ['html', 'gfm']) {
    const { result } = render(page, { format });
    assert.notEqual(result.status, 0, format);
    assert.ok(result.stderr.includes('py-exercise: tests written with check(...) cannot run (exercise: call: what is wrong):\n'
      + '  - first: `check(f(1))`: ' + FEWER + '.\n'
      + '  - first: `check(f(1), 2, tolerance=0.1)`: ' + keyword('tolerance') + '.\n'
      + '  - second: `check(f(1), 2, 0.001)`: ' + number('0.001') + '.\n'
      + 'A test case is check(value, expected), with an optional hint and tolerance: check(f(2), 4, "A hint", tol=1e-6).'), format + '\n' + result.stderr);
  }
  const one = render(exercise('only', 'def f(x):\n    pass\n## TESTS ##\ncheck(f(1))')).result;
  assert.match(one.stderr, /py-exercise: a test written with check\(\.\.\.\) cannot run \(exercise: call: what is wrong\):\n  - only: `check\(f\(1\)\)`/);
});

test('an exercise with check() tests renders; one whose learner writes check is not read for check() calls', { skip }, () => {
  const { result, output } = render(exercise('hertz', 'def hertz(T):\n    pass\n## TESTS ##\ncheck(hertz(0.005), 200, "Hint")\ncheck(hertz(0.5), 2, tol=1e-6)')
    + exercise('own', 'def check(pw):\n    pass\n## TESTS ##\nassert check("abcd")'));
  assert.equal(result.status, 0, result.stderr);
  const data = [...output.matchAll(/window\.__pyExercises = window\.__pyExercises \|\| \[\]\)\.push\((\{.*?\})\);/g)].map(found => JSON.parse(found[1]));
  assert.deepEqual(data.map(item => [item.label, item.learnerCheck]), [['hertz', undefined], ['own', true]]);
});
