export const CATEGORIES = Object.freeze([
  'test_artifact',
  'marketing_email',
  'notification_email',
  'low_content',
]);

const CONTENT_KEYS = [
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

const SOURCE_KEYS = ['source', 'origin', 'kind', 'channel', 'type', 'provider'];
const SUBJECT_KEYS = ['subject', 'title', 'headline'];

const RULES = [
  {
    category: 'test_artifact',
    reason: 'test-observation phrase',
    pattern: /(^|\b)test observation(\b|$)/i,
  },
  {
    category: 'test_artifact',
    reason: 'S3 verification phrase',
    pattern: /\bs3[ -]?verify(|\b)|verify(ing)?\s+(the\s+)?s3\b/i,
  },
  {
    category: 'test_artifact',
    reason: 'smoke or sanity test phrase',
    pattern: /\b(smoke|sanity|integration|unit|end[ -]to[ -]end)\s+test\b/i,
  },
  {
    category: 'test_artifact',
    reason: 'test fixture phrase',
    pattern: /\btest(ing)?\s+(artifact|fixture|data|payload|message|record)\b/i,
  },
  {
    category: 'test_artifact',
    reason: 'placeholder text',
    pattern: /\b(lorem ipsum|dummy (data|text|observation|record)|placeholder text|foo\s?bar)\b/i,
  },
  {
    category: 'test_artifact',
    reason: 'test/fixture source',
    pattern: /(^|[^a-z])(test|tests|testing|fixture|eval|sandbox)([^a-z]|$)/i,
    field: 'source',
  },
  {
    category: 'marketing_email',
    reason: 'unsubscribe footer',
    pattern: /\bunsubscribe\b|\bno longer wish to receive\b|\bmanage (your )?(email )?preferences\b/i,
  },
  {
    category: 'marketing_email',
    reason: 'promotional offer',
    pattern:
      /\b(limited[ -]time|act now|special offer|free quote|trade[ -]in|financing|lease (offer|special)|dealer|promo(tion(al)?)?|\d{1,3}% off|\$\d[\d,]* off)\b/i,
  },
  {
    category: 'marketing_email',
    reason: 'email marketing boilerplate',
    pattern: /\bview (this email )?in (your )?browser\b|\bemail preferences\b|\bsponsored\b/i,
  },
  {
    category: 'notification_email',
    reason: 'no-reply automation',
    pattern: /\bno[ -]?reply\b|\bdo not reply\b|\bautomated (message|notification|email)\b/i,
  },
  {
    category: 'notification_email',
    reason: 'notification or digest',
    pattern:
      /\b(notification|digest|newsletter|calendar (invite|notification)|you have (a )?new|daily summary|weekly summary)\b/i,
  },
];

const LOW_CONTENT_EXACT =
  /^(ok(ay)?|thanks?|thank you|thx|yes|no|hi|hello|hey|test|ping|done|\.+|-+|n\/?a)$/i;

function pick(value, keys) {
  if (!value || typeof value !== 'object') return undefined;
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key];
  }
  return undefined;
}

export function normalizeObservation(observation) {
  const text =
    typeof observation === 'string'
      ? observation
      : pick(observation, CONTENT_KEYS) ?? '';
  const source =
    typeof observation === 'object' && observation
      ? pick(observation, SOURCE_KEYS) ?? 'unknown'
      : 'unknown';
  const subject =
    typeof observation === 'object' && observation
      ? pick(observation, SUBJECT_KEYS) ?? ''
      : '';
  return {
    text: String(text),
    subject: String(subject),
    source: String(source).toLowerCase(),
  };
}

function tokenStats(text) {
  const tokens = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const unique = new Set(tokens);
  return {
    tokens: tokens.length,
    unique: unique.size,
    uniqueRatio: tokens.length ? unique.size / tokens.length : 0,
  };
}

export function classifyObservation(observation) {
  const { text, subject, source } = normalizeObservation(observation);
  const haystack = `${subject}\n${text}`;
  const reasons = [];
  const categories = new Set();

  for (const rule of RULES) {
    const target = rule.field === 'source' ? source : haystack;
    if (rule.pattern.test(target)) {
      categories.add(rule.category);
      reasons.push(rule.reason);
    }
  }

  const stats = tokenStats(haystack);
  const stripped = haystack.replace(/\s+/g, ' ').trim();
  if (
    !stripped ||
    LOW_CONTENT_EXACT.test(stripped) ||
    stats.tokens < 4 ||
    (stats.tokens < 12 && stats.uniqueRatio < 0.6)
  ) {
    categories.add('low_content');
    reasons.push(
      !stripped
        ? 'empty content'
        : LOW_CONTENT_EXACT.test(stripped)
          ? 'placeholder acknowledgement'
          : `low token count (${stats.tokens})`,
    );
  }

  for (const category of CATEGORIES) {
    if (categories.has(category)) {
      return {
        junk: true,
        category,
        categories: [...categories],
        reasons,
        tokens: stats.tokens,
        source,
      };
    }
  }

  return {
    junk: false,
    category: null,
    categories: [],
    reasons: [],
    tokens: stats.tokens,
    source,
  };
}

export function createIngestionFilter(options = {}) {
  const enabled = options.enabled ?? false;
  const blocked = new Set(options.categories ?? CATEGORIES);
  return {
    enabled,
    inspect(observation) {
      const verdict = classifyObservation(observation);
      const reject =
        enabled && verdict.junk && blocked.has(verdict.category);
      return {
        ...verdict,
        reject,
        action: reject ? 'reject' : 'accept',
        filterEnabled: enabled,
      };
    },
  };
}

export function shouldReject(observation, options = {}) {
  return createIngestionFilter(options).inspect(observation).reject;
}
