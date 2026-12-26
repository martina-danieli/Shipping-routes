import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LANGUAGES, pickLanguage } from '../lib/i18n.js';

const shape = (o) => Object.entries(o).filter(([k]) => k !== 'ports')
  .map(([k, v]) => `${k}:${v?.constructor === Object ? shape(v) : typeof v}`).sort().join();

test('every language has the same text entries', () => {
  for (const [code, strings] of Object.entries(LANGUAGES)) assert.equal(shape(strings), shape(LANGUAGES.en), code);
});

test('everything the page marks for translation exists, and each language has a button', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const [, key] of html.matchAll(/data-t(?:-label)?="(\w+)"/g)) assert.ok(LANGUAGES.en.page[key], key);
  assert.deepEqual([...html.matchAll(/data-lang="(\w+)"/g)].map((m) => m[1]), Object.keys(LANGUAGES));
});

test('language choice: saved, then browser, then English', () => {
  assert.equal(pickLanguage('en', ['it-IT']), 'en');
  assert.equal(pickLanguage(null, ['fr-FR', 'it-IT', 'en']), 'it');
  assert.equal(pickLanguage('xx', ['fr']), 'en');
  assert.equal(pickLanguage(null), 'en');
});
