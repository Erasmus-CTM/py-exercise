// NOTICE says py-exercise is AGPL-3.0-or-later (LICENSE); `quarto add` copies only the extension folder, so the folder carries the same text.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the extension folder ships the AGPL licence text of the repository', () => {
  const folder = read('_extensions/py-exercise/LICENSE');
  assert.match(folder, /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  assert.equal(folder, read('LICENSE'));
  assert.match(read('NOTICE').replace(/\s+/g, ' '), /_extensions\/py-exercise\/LICENSE/);
});
