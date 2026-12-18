import * as fs from 'fs';
import * as path from 'path';

/**
 * TypeScript port of the humanizer / detector from linkedin-agent-skill (MIT, Jake Schincariol).
 * Three cleaning passes (invisible characters, typography, slop lexicon) and a five-check panel
 * scored 0-100 (higher = more human). Reads backend/data/posts/slop.json.
 */

interface Lexicon {
  words: { find: string; replace: string; family?: string }[];
  phrases: { find: string; replace: string; family?: string }[];
  invisible: { cp: string; name: string; action: 'delete' | 'space' }[];
  typographic: { from: string; name: string; to: string }[];
  structures: { id: string; regex: string; name: string; fix: string }[];
}

export interface HumanizeReport {
  text: string;
  changes: { pass: 'invisible' | 'typography' | 'lexicon'; name: string; count: number; to?: string }[];
  flags: { id: string; name: string; fix: string; count: number }[];
}

export interface DetectReport {
  checks: Record<'BURSTINESS' | 'SPECIFICITY' | 'SLOP DENSITY' | 'FINGERPRINT' | 'VOICE', { score: number; detail: string }>;
  humanScore: number;
  verdict: 'PASS' | 'REVIEW' | 'FLAGGED';
  weakest: string;
}

let lexCache: { mtime: number; lex: Lexicon } | null = null;

export function lexiconPath(): string {
  return path.resolve(process.cwd(), 'data', 'posts', 'slop.json');
}

export function loadLexicon(): Lexicon {
  const p = lexiconPath();
  const mtime = fs.statSync(p).mtimeMs;
  if (lexCache && lexCache.mtime === mtime) return lexCache.lex;
  const lex = JSON.parse(fs.readFileSync(p, 'utf8')) as Lexicon;
  lexCache = { mtime, lex };
  return lex;
}

const URL_RE = /https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/g;

function codepoint(spec: string): number | [number, number] {
  if (spec.includes('-')) {
    const [a, b] = spec.split('-');
    return [parseInt(a.slice(2), 16), parseInt(b.slice(2), 16)];
  }
  return parseInt(spec.slice(2), 16);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Python-style (?i) prefix -> JS flags. */
function toRegExp(src: string, extraFlags = ''): RegExp | null {
  let flags = 'g' + extraFlags;
  let body = src;
  const m = body.match(/^\(\?([a-z]+)\)/);
  if (m) {
    if (m[1].includes('i') && !flags.includes('i')) flags += 'i';
    if (m[1].includes('m') && !flags.includes('m')) flags += 'm';
    body = body.slice(m[0].length);
  }
  // Python's \UXXXXXXXX escapes (emoji) are not JavaScript syntax: convert to \u{...} and use the u flag.
  if (/\\U[0-9A-Fa-f]{8}/.test(body)) {
    body = body.replace(/\\U([0-9A-Fa-f]{8})/g, (_m, h: string) => `\\u{${h.replace(/^0+/, '') || '0'}}`);
    if (!flags.includes('u')) flags += 'u';
  }
  try {
    return new RegExp(body, flags);
  } catch {
    return null;
  }
}

function matchCase(src: string, repl: string): string {
  if (!repl) return repl;
  if (src === src.toUpperCase() && src.length > 1) return repl.toUpperCase();
  if (src[0] === src[0].toUpperCase() && src.slice(1) === src.slice(1).toLowerCase()) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

export function humanize(input: string, lex: Lexicon = loadLexicon()): HumanizeReport {
  const changes: HumanizeReport['changes'] = [];
  // Protect URLs so no pass rewrites inside a link.
  const urls: string[] = [];
  let text = input.replace(URL_RE, (u) => {
    urls.push(u);
    return `\u0000URL${urls.length - 1}\u0000`;
  });

  // 1. invisible characters
  for (const entry of lex.invisible) {
    const cp = codepoint(entry.cp);
    const re = Array.isArray(cp) ? new RegExp(`[${escapeRe(String.fromCodePoint(cp[0]))}-${escapeRe(String.fromCodePoint(cp[1]))}]`, 'gu') : new RegExp(escapeRe(String.fromCodePoint(cp)), 'gu');
    const n = (text.match(re) || []).length;
    if (n) {
      changes.push({ pass: 'invisible', name: `${entry.cp} ${entry.name}`, count: n });
      text = text.replace(re, entry.action === 'delete' ? '' : ' ');
    }
  }
  const stray = Array.from(text).filter((c) => /\p{Cf}/u.test(c) && c !== '\u0000');
  if (stray.length) {
    changes.push({ pass: 'invisible', name: 'other invisible format chars', count: stray.length });
    text = Array.from(text)
      .filter((c) => !/\p{Cf}/u.test(c) || c === '\u0000')
      .join('');
  }

  // 2. typography
  for (const entry of lex.typographic) {
    const ch = entry.from;
    const n = text.split(ch).length - 1;
    if (!n) continue;
    changes.push({ pass: 'typography', name: `${ch} ${entry.name}`, count: n, to: entry.to.trim() || '(space)' });
    if (ch === '—') {
      text = text.replace(/\s*—\s*/g, ', ');
    } else if (ch === '–') {
      text = text.replace(/\s*–\s*(?=\d)/g, '-');
      text = text.replace(/\s+–\s+/g, ', ');
      text = text.split('–').join('-');
    } else {
      text = text.split(ch).join(entry.to);
    }
  }
  text = text.replace(/,\s*([,.;:!?])/g, '$1').replace(/,\s*\n/g, '\n');

  // 3. lexicon
  const entries = [...lex.phrases, ...lex.words].sort((a, b) => b.find.length - a.find.length);
  for (const entry of entries) {
    const re = new RegExp(`\\b${escapeRe(entry.find).replace(/\\ /g, '\\s+')}\\b`, 'gi');
    let n = 0;
    text = text.replace(re, (m) => {
      n++;
      return matchCase(m, entry.replace);
    });
    if (n) changes.push({ pass: 'lexicon', name: entry.find, count: n, to: entry.replace });
  }

  // structural tells: flagged, never rewritten
  const flags: HumanizeReport['flags'] = [];
  for (const s of lex.structures) {
    const re = toRegExp(s.regex, 'm');
    if (!re) continue;
    const n = (text.match(re) || []).length;
    if (n) flags.push({ id: s.id, name: s.name, fix: s.fix, count: n });
  }

  // restore URLs
  urls.forEach((u, i) => {
    text = text.split(`\u0000URL${i}\u0000`).join(u);
  });
  return { text, changes, flags };
}

// ------------------------------------------------------------------ detection panel

const SENT_RE = /[^.!?\n]+[.!?]*/g;
const WORD_RE = /[A-Za-z']+/g;
const CONTRACTIONS = /\b\w+'(?:s|t|re|ve|ll|d|m)\b/gi;
const PRONOUNS = /\b(i|me|my|mine|we|us|our|you|your)\b/gi;
const NUMBERS = /\b\d[\d,.]*%?\b|\$\d/g;
const PROPER = /(?<![.!?]\s)(?<!^)\b[A-Z][a-z]{2,}\b/gm;

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const scale = (value: number, human: number, machine: number) => (human === machine ? 50 : clamp(((value - machine) / (human - machine)) * 100));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pstdev = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const sentences = (t: string) => (t.match(SENT_RE) || []).map((s) => s.trim()).filter((s) => s.split(/\s+/).length > 2);
const words = (t: string) => t.match(WORD_RE) || [];

export function detect(text: string, lex: Lexicon = loadLexicon()): DetectReport {
  const w = words(text);
  const per100 = w.length ? 100 / w.length : 0;

  // burstiness
  const lens = sentences(text).map((s) => s.split(/\s+/).length);
  let burst: [number, string];
  if (lens.length < 4) burst = [50, 'too short to judge'];
  else {
    const cv = pstdev(lens) / (mean(lens) || 1);
    burst = [scale(cv, 0.7, 0.22), `variation ${cv.toFixed(2)} across ${lens.length} sentences (want 0.55+)`];
  }

  // specificity
  let spec: [number, string];
  if (w.length < 25) spec = [50, 'too short to judge'];
  else {
    const hits = (text.match(NUMBERS) || []).length + new Set(text.match(PROPER) || []).size;
    const density = hits * per100;
    spec = [scale(density, 6, 0.5), `${hits} concrete markers, ${density.toFixed(1)} per 100 words (want 4+)`];
  }

  // slop density
  let hits = 0;
  const found: string[] = [];
  for (const entry of [...lex.words, ...lex.phrases]) {
    const re = new RegExp(`\\b${escapeRe(entry.find).replace(/\\ /g, '\\s+')}\\b`, 'gi');
    const n = (text.match(re) || []).length;
    if (n) {
      hits += n;
      found.push(entry.find);
    }
  }
  const slopDensity = w.length ? (hits * 100) / w.length : 0;
  const slop: [number, string] = [
    w.length ? scale(slopDensity, 0, 4) : 50,
    `${hits} stock terms, ${slopDensity.toFixed(1)} per 100 words${found.length ? ` (${found.sort().slice(0, 4).join(', ')}${found.length > 4 ? ', ...' : ''})` : ''}`,
  ];

  // fingerprint
  const invisible = Array.from(text).filter((c) => /\p{Cf}/u.test(c)).length;
  const em = text.split('—').length - 1;
  const curly = ['‘', '’', '“', '”'].reduce((n, c) => n + (text.split(c).length - 1), 0);
  const ellip = text.split('…').length - 1;
  const nbsp = [' ', ' ', ' '].reduce((n, c) => n + (text.split(c).length - 1), 0);
  const total = invisible * 4 + em * 2 + curly + ellip + nbsp;
  const per1k = (total * 1000) / Math.max(text.length, 1);
  const finger: [number, string] = [scale(per1k, 0, 12), `${invisible} invisible, ${em} em dash, ${curly} curly quote, ${ellip} ellipsis, ${nbsp} hard space`];

  // voice
  let voice: [number, string];
  if (w.length < 25) voice = [50, 'too short to judge'];
  else {
    const contractions = (text.match(CONTRACTIONS) || []).length * per100;
    const person = (text.match(PRONOUNS) || []).length * per100;
    let tells = 0;
    const names: string[] = [];
    for (const s of lex.structures) {
      const re = toRegExp(s.regex, 'm');
      if (!re) continue;
      const n = (text.match(re) || []).length;
      if (n) {
        tells += n;
        names.push(s.id);
      }
    }
    const bullets = (text.match(/^\s*[-*•]\s+(.+)$/gm) || []).map((b) => b.split(/\s+/).length);
    const uniform = bullets.length >= 3 && pstdev(bullets) < 1.6;
    let score = scale(contractions, 3, 0) * 0.35 + scale(person, 8, 1) * 0.35 + clamp(100 - tells * 22) * 0.3;
    if (uniform) {
      score -= 12;
      names.push('uniform-bullets');
    }
    voice = [clamp(score), `${contractions.toFixed(1)} contractions, ${person.toFixed(1)} personal pronouns per 100 words, ${tells} structural tell(s)${names.length ? ` [${names.slice(0, 4).join(', ')}]` : ''}`];
  }

  const checks = {
    BURSTINESS: { score: burst[0], detail: burst[1] },
    SPECIFICITY: { score: spec[0], detail: spec[1] },
    'SLOP DENSITY': { score: slop[0], detail: slop[1] },
    FINGERPRINT: { score: finger[0], detail: finger[1] },
    VOICE: { score: voice[0], detail: voice[1] },
  } as DetectReport['checks'];
  const scores = Object.values(checks).map((c) => c.score);
  const overall = mean(scores) * 0.6 + Math.min(...scores) * 0.4;
  const verdict: DetectReport['verdict'] = overall >= 70 && Math.min(...scores) >= 55 ? 'PASS' : overall >= 50 ? 'REVIEW' : 'FLAGGED';
  const weakest = (Object.keys(checks) as (keyof DetectReport['checks'])[]).reduce((a, b) => (checks[a].score <= checks[b].score ? a : b));
  return { checks, humanScore: Math.round(overall * 10) / 10, verdict, weakest };
}

export function renderPanel(r: DetectReport): string {
  const bar = (s: number) => '#'.repeat(Math.round((s / 100) * 24)).padEnd(24, '.');
  const lines = Object.entries(r.checks).map(([k, v]) => `${k.padEnd(13)} ${bar(v.score)} ${v.score.toFixed(1).padStart(5)}  ${v.detail}`);
  lines.push(`${'HUMAN SCORE'.padEnd(13)} ${bar(r.humanScore)} ${r.humanScore.toFixed(1).padStart(5)}  ${r.verdict}${r.verdict !== 'PASS' ? ` (weakest: ${r.weakest})` : ''}`);
  return lines.join('\n');
}
