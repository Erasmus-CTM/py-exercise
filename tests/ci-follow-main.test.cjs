// py-exercise pins no other Erasmus-CTM repository by default: its CI checks out the current main of ctm-libs and
// ctm-checkers, a CTM-Review-Refs trailer selects other commits, and each run logs the commits it resolved.
// The reviewed ctm-libs input of assets-guards.yml (ASSETS_LIB_REF) is a separate, deliberate pin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const workflows = ['example.yml', 'publish-examples.yml', 'preload-browser.yml'];
const read = name => fs.readFileSync(path.join(root, '.github/workflows', name), 'utf8');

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

test('the review trailer is still read in every workflow that checks out a dependency', () => {
  for (const name of workflows) assert.match(read(name), /python3 \.github\/review-dependencies\.py/, name);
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
