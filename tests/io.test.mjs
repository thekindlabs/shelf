// Run: node --test tests/io.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, fromCSV, fromJSON, toCSV, parseImport } from '../io.js';
import { normalizeUrl } from '../db.js';

test('parseCSV handles quotes, commas and newlines', () => {
  const rows = parseCSV('a,b\n"x, y","he said ""hi""\nthere"\r\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'he said "hi"\nthere']]);
});

test('Pocket CSV export', () => {
  const csv = 'title,url,time_added,tags,status\nHello,https://ex.com/a,1700000000,news|tech,unread\nOld,https://ex.com/b,1600000000,,archive\n';
  const items = fromCSV(csv);
  assert.equal(items.length, 2);
  assert.equal(items[0].url, 'https://ex.com/a');
  assert.deepEqual(items[0].tags, ['news', 'tech']);
  assert.equal(items[0].savedAt, 1700000000000);
  assert.equal(items[0].status, 'unread');
  assert.equal(items[1].status, 'archived');
});

test('Instapaper CSV export', () => {
  const csv = 'URL,Title,Selection,Folder,Timestamp\nhttps://ex.com/x,X,,Starred,1700000000\nhttps://ex.com/y,Y,,Archive,1700000001\nhttps://ex.com/z,Z,,Recipes,1700000002\n';
  const items = fromCSV(csv);
  assert.equal(items[0].favorite, true);
  assert.equal(items[1].status, 'archived');
  assert.deepEqual(items[2].tags, ['recipes']);
});

test('Omnivore-style JSON', () => {
  const json = JSON.stringify([{ title: 'T', url: 'https://ex.com/o', labels: [{ name: 'AI' }], state: 'Archived', savedAt: '2024-01-02T00:00:00Z' }]);
  const { backup, items } = fromJSON(json);
  assert.equal(backup, false);
  assert.equal(items[0].status, 'archived');
  assert.deepEqual(items[0].tags, ['ai']);
});

test('Pocket API style JSON object list', () => {
  const json = JSON.stringify({ list: { 1: { given_url: 'https://ex.com/p', resolved_title: 'P', time_added: '1700000000' } } });
  const { items } = fromJSON(json);
  assert.equal(items[0].url, 'https://ex.com/p');
  assert.equal(items[0].title, 'P');
});

test('Shelf backup round-trips', () => {
  const { backup, items } = fromJSON(JSON.stringify({ app: 'shelf', version: 1, articles: [{ id: '1', url: 'https://a.b' }] }));
  assert.equal(backup, true);
  assert.equal(items.length, 1);
});

test('plain text URL list', () => {
  const { items } = parseImport('links.txt', 'https://a.com/1\nnot a url\nhttps://b.com/2');
  assert.equal(items.length, 2);
});

test('CSV export escapes fields', () => {
  const out = toCSV([{ title: 'Hi, "you"', url: 'https://x.y', savedAt: 1700000000000, tags: ['a', 'b'], status: 'archived', favorite: true }]);
  assert.equal(out.split('\n')[1], '"Hi, ""you""",https://x.y,1700000000,a|b,archive,1');
});

test('normalizeUrl strips tracking params and hash', () => {
  assert.equal(normalizeUrl('http://ex.com/post/?utm_source=x&id=3#top'), 'https://ex.com/post/?id=3');
  assert.equal(normalizeUrl('https://ex.com/post/'), 'https://ex.com/post');
});
