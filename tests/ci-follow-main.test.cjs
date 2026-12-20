// py-exercise pins no other Erasmus-CTM repository by default: its CI checks out the current main of ctm-libs and
// ctm-checkers, a CTM-Review-Refs trailer selects other commits, and each run logs the commits it resolved.
// The script that reads the trailer is the one copy in the umbrella (ctm-assessment tools/ci, at its main), as in
// ctm-libs and math-exercise; py-exercise keeps no copy of its own.
// The reviewed ctm-libs input of assets-guards.yml (ASSETS_LIB_REF) is a separate, deliberate pin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const workflows = ['example.yml', 'publish-examples.yml', 'preload-browser.yml'];
const read = name => fs.readFileSync(path.join(root, '.github/workflows', name), 'utf8');
const allWorkflows = fs.readdirSync(path.join(root, '.github/workflows')).filter(name => /\.ya?ml$/.test(name));
const UMBRELLA_SCRIPT = '_ci/ctm-assessment/tools/ci/review-dependencies.py';

test('the workflows that check out ctm-libs and ctm-checkers default to main, never to a commit', () => {
  for (const name of workflows) {
    const lines = read(name).split('\n');
    let seen = 0;
    lines.forEach((line, i) => {
      if (!/repository:\s*Erasmus-CTM\/(ctm-libs|ctm-checkers)\b/.test(line)) return;
      const ref = lines.slice(i, i + 3).find(x => /^\s*ref:/.test(x));
      assert.match(ref, /ref: \$\{\{ steps\.review\.outputs\['ctm-(libs|checkers)'\] \|\| 'main' \}\}\s*$/, `${name}: ${ref}`);
      assert.doesNotMatch(ref, /[0-9a-f]{40}/, name);
      seen += 1;
    });
    assert.ok(seen >= 1, name);
  }
});

test('the review trailer is still read in every workflow that checks out a dependency, by the umbrella\'s script', () => {
  for (const name of workflows) {
    const text = read(name);
    // A sparse checkout of the umbrella's tools/ci at its main, then the script from there.
    assert.match(text, /repository: Erasmus-CTM\/ctm-assessment\n\s+ref: main\n\s+path: _ci\/ctm-assessment\n\s+sparse-checkout: tools\/ci\n\s+persist-credentials: false\n/, name);
    assert.match(text, /^\s+run: python3 _ci\/ctm-assessment\/tools\/ci\/review-dependencies\.py$/m, name);
    assert.ok(text.indexOf(UMBRELLA_SCRIPT) < text.indexOf('repository: Erasmus-CTM/ctm-libs'), `${name}: the refs are read before ctm-libs is fetched`);
  }
});

test('there is no local copy of review-dependencies.py and no workflow runs one', () => {
  assert.equal(fs.existsSync(path.join(root, '.github/review-dependencies.py')), false, '.github/review-dependencies.py');
  const tracked = spawnSync('git', ['ls-files', '--', '*review-dependencies*'], { cwd: root, encoding: 'utf8' });
  if (!tracked.error && tracked.status === 0) assert.equal(tracked.stdout.trim(), '', 'tracked copies of review-dependencies');
  for (const name of allWorkflows) {
    for (const line of read(name).split('\n')) {
      if (!/review-dependencies\.py/.test(line) || /^\s*#/.test(line)) continue;
      assert.ok(line.includes(UMBRELLA_SCRIPT), `${name}: ${line.trim()}`);
    }
  }
});

test('each run logs the dependency commits it resolved', () => {
  for (const name of workflows) {
    const text = read(name);
    assert.match(text, /Dependency commits this run resolved/, name);
    assert.match(text, /git -C _ctm-libs-source rev-parse HEAD/, name);
    assert.match(text, /GITHUB_STEP_SUMMARY/, name);
  }
  for (const name of ['example.yml', 'publish-examples.yml']) assert.match(read(name), /git -C _ctm-checkers-source rev-parse HEAD/, name);
});

test('the reviewed asset input stays pinned', () => {
  assert.match(read('assets-guards.yml'), /ASSETS_LIB_REF: [0-9a-f]{40}/);
});

test('manual previews on other refs cannot deploy or displace a main build', () => {
  const workflow = read('publish-examples.yml');
  assert.match(workflow, /^  group: python-examples-pages-\$\{\{ github\.ref \}\}$/m);
  assert.match(workflow, /^  deploy:\n    if: github\.ref == 'refs\/heads\/main'$/m);
  assert.match(workflow, /^  cancel-in-progress: false$/m);
});
