import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { classifyObservation, shouldReject } from './classify.mjs';
import { analyzeObservations, readJsonl, readSqlite } from './analyze.mjs';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const here = path.dirname(fileURLToPath(import.meta.url));

test('classifies the test observation from S3 verify', () => {
  const verdict = classifyObservation({
    content: 'Test observation from S3 verify',
    source: 'pattern-notes',
  });
  assert.equal(verdict.junk, true);
  assert.equal(verdict.category, 'test_artifact');
  assert.match(verdict.reasons.join(' '), /test-observation|S3/);
});

test('classifies a car dealer marketing email', () => {
  const verdict = classifyObservation({
    subject: 'Your trade-in is waiting',
    content:
      'Riverside Motors has a limited-time financing offer. 20% off service. Unsubscribe here.',
    source: 'gmail',
  });
  assert.equal(verdict.junk, true);
  assert.equal(verdict.category, 'marketing_email');
});

test('classifies a no-reply notification', () => {
  const verdict = classifyObservation({
    content: 'You have a new notification. This is an automated message from no-reply@example.com.',
    source: 'gmail',
  });
  assert.equal(verdict.junk, true);
  assert.equal(verdict.category, 'notification_email');
});

test('classifies low-content acknowledgements', () => {
  const verdict = classifyObservation({ content: 'ok', source: 'chat' });
  assert.equal(verdict.junk, true);
  assert.equal(verdict.category, 'low_content');
});

test('keeps substantive observations', () => {
  const verdict = classifyObservation({
    content:
      'Greg noted that the decay parameter should align with Drift because the quiz scheduler reads the same activation value.',
    source: 'pattern-notes',
  });
  assert.equal(verdict.junk, false);
  assert.equal(verdict.category, null);
});

test('filter only rejects when explicitly enabled', () => {
  const observation = { content: 'Test observation from S3 verify', source: 'test' };
  assert.equal(shouldReject(observation), false);
  assert.equal(shouldReject(observation, { enabled: true }), true);
  assert.equal(
    shouldReject(observation, { enabled: true, categories: ['marketing_email'] }),
    false,
  );
});

test('analyzes only the last N observations', () => {
  const observations = [
    ...Array.from({ length: 10 }, (_, i) => ({
      content: `Test observation ${i} from S3 verify`,
      source: 'tests',
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      content: `Substantive observation number ${i} about retrieval signals and graph edges.`,
      source: 'pattern-notes',
    })),
  ];
  const report = analyzeObservations(observations, { limit: 5 });
  assert.equal(report.sample_size, 5);
  assert.equal(report.junk_count, 0);
  assert.equal(report.junk_percent, 0);
});

test('samples the 500 newest rows in a sqlite store', () => {
  const dir = fs.mkdtempSync(path.join(here, '.tmp-'));
  const dbPath = path.join(dir, 'brain.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      'create table observations (id integer primary key, content text, source text, created_at text)',
    );
    const insert = db.prepare(
      'insert into observations (content, source, created_at) values (?, ?, ?)',
    );
    for (let i = 0; i < 100; i += 1) {
      insert.run(`Test observation from S3 verify ${i}`, 'tests', `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z`);
    }
    for (let i = 0; i < 500; i += 1) {
      insert.run(
        `Substantive observation ${i} about retrieval strength, fusion and graph neighbours.`,
        'pattern-notes',
        `2026-02-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`,
      );
    }
    const input = readSqlite(dbPath, { limit: 500 });
    assert.equal(input.table, 'observations');
    assert.equal(input.totalRows, 600);
    assert.equal(input.observations.length, 500);
    const report = analyzeObservations(input.observations, { limit: 500 });
    assert.equal(report.sample_size, 500);
    assert.equal(report.junk_count, 0);
    assert.equal(report.sources['pattern-notes'], 500);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reads a jsonl export and reports junk rate and sources', () => {
  const dir = fs.mkdtempSync(path.join(here, '.tmp-'));
  const file = path.join(dir, 'observations.jsonl');
  const rows = [
    { content: 'Test observation from S3 verify', source: 'tests' },
    { content: 'Great financing at the dealer, unsubscribe anytime', source: 'gmail' },
    { content: 'Substantive note about ACT-R activation and decay constants.', source: 'notes' },
    { content: 'ok', source: 'chat' },
  ];
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
  try {
    const report = analyzeObservations(readJsonl(file), { limit: 500 });
    assert.equal(report.sample_size, 4);
    assert.equal(report.junk_count, 3);
    assert.equal(report.junk_percent, 75);
    assert.deepEqual(report.junk_by_source, { tests: 1, gmail: 1, chat: 1 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
