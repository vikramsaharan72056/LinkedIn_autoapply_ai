import { JdCoverage } from './jd-analysis';
import { targetSignals } from './target-signals';

/** Titles above the owner's level (about 4 years). */
const TOO_SENIOR = /\b(lead|principal|staff|architect|head|director|manager|vp)\b/i;

export interface FitScore {
  score: number;
  tooSenior: boolean;
  /** Required tools the owner lacks (alternatives left out), split by whether the master's facts rule them out. */
  missingSoft: string[];
  missingHard: string[];
  /** Hard gaps the posting keeps coming back to (3+ lines): the job is built on them. */
  central: string[];
  parts: string[];
}

/**
 * Fit of a job for the owner from the coverage report: the share of required tools covered and how many there are,
 * a title naming one, a shared domain and nice-to-haves; minus required tools the owner lacks (much more for those
 * the master's own facts rule out, most when the posting is built on them), titles above the owner's level and a
 * 4-year floor (5+ is dropped before scoring). 0-95.
 */
export function fitScore(cov: JdCoverage, title: string, minExp: number | null, jdText = ''): FitScore {
  const must = cov.missing.filter((m) => m.weight >= 1 && !m.alt);
  const missingSoft = must.filter((m) => !m.hard).map((m) => m.term);
  const missingHard = must.filter((m) => m.hard).map((m) => m.term);
  const central = must.filter((m) => m.hard && m.count >= 3).map((m) => m.term);
  const preferred = cov.matched.filter((m) => m.weight < 1 && m.weight > 0.2).length;
  const tooSenior = TOO_SENIOR.test(title);
  const parts: [string, number][] = [
    ['base', 40],
    [`${Math.round(cov.coverage * 100)}% of required tools`, Math.round(20 * cov.coverage)],
    [`${cov.mustMatched} required tools you have`, Math.min(20, 2 * cov.mustMatched)],
    ['nice-to-haves you have', Math.min(4, preferred)],
    ['title names your stack', cov.titleHit ? 5 : 0],
    [`domain: ${cov.domainMatch.join(', ')}`, cov.domainMatch.length ? 5 : 0],
    [`missing ${missingSoft.join(', ')}`, -5 * Math.min(3, missingSoft.length)],
    [`not in your experience: ${missingHard.join(', ')}`, -8 * Math.min(3, missingHard.length)],
    [`built on ${central.join(', ')}`, central.length ? -10 : 0],
    ['title above your level', tooSenior ? -15 : 0],
    // The owner has 4 years since Nov 2026: a 4-year ask is no longer a stretch (the old -5 is gone).
    // Career target 2026-11-25 (target-signals.ts): AI-first startup roles up, service / low-pay roles down.
    ...targetSignals(title, jdText).parts,
  ];
  const raw = parts.reduce((n, [, v]) => n + v, 0);
  return {
    score: Math.max(0, Math.min(95, Math.round(raw))),
    tooSenior,
    missingSoft,
    missingHard,
    central,
    parts: parts.filter(([k, v]) => v !== 0 && k !== 'base').map(([k, v]) => `${k} (${v > 0 ? '+' : ''}${v})`),
  };
}
