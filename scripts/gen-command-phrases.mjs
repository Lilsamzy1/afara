// Writes the Android copy of web/command-phrases.js. Run after editing that file:
//   node scripts/gen-command-phrases.mjs
import { readFileSync, writeFileSync } from 'node:fs';

import { EXTRA_NAMES, PHRASES } from '../web/command-phrases.js';

const q = (s) => JSON.stringify(s);
const lines = [
  'package app.afara.sdk',
  '',
  '// Generated from web/command-phrases.js by scripts/gen-command-phrases.mjs. Do not edit by hand.',
  '',
  'internal object AfaraCommandPhrases {',
  '    /** Command phrases in other languages and the English words they stand for, by language. */',
  '    val PHRASES: Map<String, List<Pair<String, String>>> = mapOf(',
  ...Object.entries(PHRASES).flatMap(([code, list]) => [
    `        ${q(code)} to listOf(`,
    ...list.map(([from, to]) => `            ${q(from)} to ${q(to)},`),
    '        ),',
  ]),
  '    )',
  '',
  '    /** Extra language names, added to the names in AfaraCommands. */',
  '    val EXTRA_NAMES: Map<String, List<String>> = mapOf(',
  ...Object.entries(EXTRA_NAMES).map(([code, names]) => `        ${q(code)} to listOf(${names.map(q).join(', ')}),`),
  '    )',
  '}',
  '',
];
const out = new URL('../android/sdk/src/main/kotlin/app/afara/sdk/AfaraCommandPhrases.kt', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== lines.join('\n')) {
    console.error('AfaraCommandPhrases.kt is out of date: run node scripts/gen-command-phrases.mjs');
    process.exit(1);
  }
} else {
  writeFileSync(out, lines.join('\n'));
  console.log('wrote', out.pathname);
}
