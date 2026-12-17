import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, classifyObservation } from './classify.mjs';

const require = createRequire(import.meta.url);

const CONTENT_COLUMNS = [
  'content',
  'text',
  'body',
  'observation',
  'note',
  'message',
  'value',
  'payload',
  'summary',
];
const SOURCE_COLUMNS = ['source', 'origin', 'kind', 'channel', 'type', 'provider'];
const TIME_COLUMNS = [
  'created_at',
  'inserted_at',
  'timestamp',
  'ts',
  'created',
  'observed_at',
  'occurred_at',
];
const ID_COLUMNS = ['id', 'rowid', 'uuid', 'observation_id'];

function pickColumn(columns, candidates) {
  const lower = new Map(columns.map((c) => [c.toLowerCase(), c]));
  for (const candidate of candidates) {
    if (lower.has(candidate)) return lower.get(candidate);
  }
  return null;
}

export function readJsonl(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function readSqlite(filePath, { table, limit } = {}) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    const message =
      'node:sqlite is unavailable; pass --jsonl with an exported observations file instead';
    throw new Error(message);
  }
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const tables = db
      .prepare(
        "select name from sqlite_master where type = 'table' and name not like 'sqlite_%'",
      )
      .all()
      .map((row) => row.name);
    if (!tables.length) throw new Error('no tables found in sqlite database');
    const chosen = table ?? (tables.includes('observations') ? 'observations' : tables[0]);
    const columns = db
      .prepare(`pragma table_info(${JSON.stringify(chosen)})`)
      .all()
      .map((row) => row.name);
    const contentColumn = pickColumn(columns, CONTENT_COLUMNS) ?? pickColumn(columns, ID_COLUMNS);
    if (!contentColumn) {
      throw new Error(
        `no content column in ${chosen}; columns: ${columns.join(', ')}`,
      );
    }
    const sourceColumn = pickColumn(columns, SOURCE_COLUMNS);
    const timeColumn = pickColumn(columns, TIME_COLUMNS);
    const idColumn = pickColumn(columns, ID_COLUMNS);
    const orderBy = timeColumn
      ? `${JSON.stringify(timeColumn)} desc`
      : idColumn
        ? `${JSON.stringify(idColumn)} desc`
        : 'rowid desc';
    const select = [
      `${JSON.stringify(contentColumn)} as content`,
      sourceColumn ? `${JSON.stringify(sourceColumn)} as source` : "'unknown' as source",
      idColumn ? `${JSON.stringify(idColumn)} as id` : 'null as id',
      timeColumn ? `${JSON.stringify(timeColumn)} as observed_at` : 'null as observed_at',
    ].join(', ');
    const totalRows = db
      .prepare(`select count(*) as total from ${JSON.stringify(chosen)}`)
      .get().total;
    const rows = db
      .prepare(
        `select ${select} from ${JSON.stringify(chosen)} order by ${orderBy} limit ?`,
      )
      .all(limit);
    return {
      observations: rows.map((row) => ({
        id: row.id,
        content: row.content,
        source: row.source,
        observed_at: row.observed_at,
      })),
      table: chosen,
      contentColumn,
      sourceColumn,
      timeColumn,
      totalRows,
    };
  } finally {
    db.close();
  }
}

export function analyzeObservations(observations, { limit = 500 } = {}) {
  const sample = observations.slice(-limit);
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  const sources = new Map();
  const junkBySource = new Map();
  const examples = [];
  let junkCount = 0;

  for (const observation of sample) {
    const verdict = classifyObservation(observation);
    const source = verdict.source || 'unknown';
    sources.set(source, (sources.get(source) ?? 0) + 1);
    if (!verdict.junk) continue;
    junkCount += 1;
    byCategory[verdict.category] += 1;
    junkBySource.set(source, (junkBySource.get(source) ?? 0) + 1);
    if (examples.length < 10) {
      examples.push({
        id: observation?.id ?? null,
        source,
        category: verdict.category,
        reasons: verdict.reasons,
        preview: String(observation?.content ?? observation?.text ?? observation ?? '')
          .replace(/\s+/g, ' ')
          .slice(0, 120),
      });
    }
  }

  const sortedEntries = (map) =>
    [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const pct = (n) => (sample.length ? Math.round((n / sample.length) * 10000) / 100 : 0);

  return {
    total_available: observations.length,
    sample_size: sample.length,
    limit,
    junk_count: junkCount,
    junk_rate: sample.length ? junkCount / sample.length : 0,
    junk_percent: pct(junkCount),
    by_category: byCategory,
    by_category_percent: Object.fromEntries(
      Object.entries(byCategory).map(([category, count]) => [category, pct(count)]),
    ),
    sources: Object.fromEntries(sortedEntries(sources)),
    junk_by_source: Object.fromEntries(sortedEntries(junkBySource)),
    examples,
  };
}

function readArgs(argv) {
  const args = { limit: 500, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--db') args.db = argv[++i];
    else if (arg === '--jsonl') args.jsonl = argv[++i];
    else if (arg === '--table') args.table = argv[++i];
    else if (arg === '--limit') args.limit = Number.parseInt(argv[++i], 10);
    else if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

export function run(argv = process.argv.slice(2)) {
  const args = readArgs(argv);
  if (args.help || (!args.db && !args.jsonl)) {
    process.stdout.write(
      [
        'Usage: node analyze.mjs --db <brain.db> [--table observations] [--limit 500] [--json]',
        '       node analyze.mjs --jsonl <observations.jsonl> [--limit 500] [--json]',
        '',
        'Reads the last N stored observations, classifies junk, and reports rate and sources.',
        'Read-only: it never inserts, updates or deletes.',
        '',
      ].join('\n'),
    );
    return null;
  }
  const input = args.db
    ? readSqlite(path.resolve(args.db), { table: args.table, limit: args.limit })
    : { observations: readJsonl(path.resolve(args.jsonl)), table: null, totalRows: null };
  const report = {
    ran_at: new Date().toISOString(),
    input: args.db ? path.basename(args.db) : path.basename(args.jsonl),
    table: input.table,
    ...analyzeObservations(input.observations, { limit: args.limit }),
  };

  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report;
  }

  const lines = [
    `Sample: ${report.sample_size} of ${report.total_available} available observations` +
      (report.table ? ` (table ${report.table})` : ''),
    `Junk: ${report.junk_count} (${report.junk_percent}%)`,
    'By category:',
    ...CATEGORIES.map(
      (category) =>
        `  ${category}: ${report.by_category[category]} (${report.by_category_percent[category]}%)`,
    ),
    'Sources:',
    ...Object.entries(report.sources).map(([source, count]) => `  ${source}: ${count}`),
    'Junk by source:',
    ...Object.entries(report.junk_by_source).map(([source, count]) => `  ${source}: ${count}`),
  ];
  if (report.examples.length) {
    lines.push('Examples:');
    for (const example of report.examples) {
      lines.push(
        `  [${example.category}] ${example.source}: ${example.preview} (${example.reasons.join('; ')})`,
      );
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  return report;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    run();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
