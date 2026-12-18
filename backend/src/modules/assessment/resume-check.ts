import * as fs from 'fs';

// pdf-parse has no bundled types that match its CJS export; require it (same as master-resume.service).
const pdfParse: (buf: Buffer) => Promise<{ text: string; numpages: number }> = require('pdf-parse');

/**
 * Automatic check of a tailored resume PDF, the way an ATS parser and a recruiter see it
 * (ported from ai-job-search's /apply verification): page count, an extractable text layer,
 * contact details present as literal text, no garbled glyphs, and how many of the posting's
 * technology keywords the PDF actually carries. Coverage is informational (a keyword the
 * profile does not support must stay a gap, never be stuffed); the other checks are blocking.
 */
export interface ResumeCheck {
  ok: boolean;
  pages: number;
  chars: number;
  contactOk: boolean;
  /** Share of the posting's technology keywords found in the PDF text, null when the posting names too few. */
  coverage: number | null;
  matched: string[];
  missing: string[];
  problems: string[];
  checkedAt: string;
}

export interface ResumeCheckOptions {
  email?: string;
  phone?: string;
  jdText?: string;
  maxPages?: number;
  minChars?: number;
}

/** Technology terms worth matching between a posting and a resume. Synonyms are grouped: any member counts. */
const TECH: string[][] = [
  ['node.js', 'nodejs', 'node js', 'node'],
  ['nestjs', 'nest.js', 'nest js'],
  ['express', 'express.js'],
  ['react', 'react.js', 'reactjs'],
  ['next.js', 'nextjs', 'next js'],
  ['angular', 'angularjs'],
  ['vue', 'vue.js', 'vuejs'],
  ['typescript'],
  ['javascript', 'es6'],
  ['python'],
  ['fastapi'],
  ['django'],
  ['flask'],
  ['java'],
  ['spring', 'spring boot'],
  ['go', 'golang'],
  ['c#', '.net', 'dotnet'],
  ['php', 'laravel'],
  ['ruby', 'rails'],
  ['postgresql', 'postgres'],
  ['mysql'],
  ['mongodb', 'mongo'],
  ['redis'],
  ['sql'],
  ['nosql'],
  ['graphql'],
  ['rest', 'rest api', 'restful'],
  ['grpc'],
  ['websocket', 'websockets'],
  ['microservices', 'microservice'],
  ['docker'],
  ['kubernetes', 'k8s'],
  ['aws'],
  ['lambda'],
  ['ec2'],
  ['s3'],
  ['azure'],
  ['gcp', 'google cloud'],
  ['terraform'],
  ['ci/cd', 'ci cd', 'cicd', 'github actions', 'jenkins'],
  ['linux'],
  ['git'],
  ['jest'],
  ['playwright'],
  ['cypress'],
  ['pytest'],
  ['tdd'],
  ['agile', 'scrum'],
  ['llm', 'llms', 'large language model'],
  ['rag', 'retrieval-augmented', 'retrieval augmented'],
  ['langchain'],
  ['langgraph'],
  ['openai', 'gpt', 'gpt-4'],
  ['claude', 'anthropic'],
  ['gemini'],
  ['pgvector', 'vector database', 'vector db', 'embeddings'],
  ['prompt engineering'],
  ['agents', 'agentic', 'multi-agent'],
  ['mcp'],
  ['machine learning', 'ml'],
  ['deep learning'],
  ['nlp'],
  ['pytorch'],
  ['tensorflow'],
  ['pandas'],
  ['celery'],
  ['rabbitmq'],
  ['kafka'],
  ['elasticsearch'],
  ['firebase'],
  ['supabase'],
  ['prisma'],
  ['typeorm'],
  ['tailwind'],
  ['html', 'css'],
  ['electron'],
  ['react native', 'expo'],
  ['flutter'],
  ['shopify'],
  ['stripe', 'razorpay', 'payment gateway'],
  ['oauth', 'jwt'],
  ['saas', 'multi-tenant', 'multitenant'],
  ['system design'],
  ['data structures', 'algorithms'],
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termRe = (t: string) => new RegExp(`(?<![a-z0-9+#.])${escapeRe(t)}(?![a-z0-9+#])`, 'i');

/** Technology keyword groups named in a posting, each represented by its first member. */
export function jdKeywords(jd: string): string[] {
  const text = (jd || '').toLowerCase();
  if (!text) return [];
  return TECH.filter((group) => group.some((t) => termRe(t).test(text))).map((g) => g[0]);
}

/** Which of the keyword groups appear in a text (any synonym counts). */
export function textCoverage(text: string, keywords: string[]): { matched: string[]; missing: string[] } {
  const lower = (text || '').toLowerCase();
  const matched: string[] = [];
  const missing: string[] = [];
  for (const k of keywords) {
    const group = TECH.find((g) => g[0] === k) || [k];
    (group.some((t) => termRe(t).test(lower)) ? matched : missing).push(k);
  }
  return { matched, missing };
}

const digits = (s: string) => (s || '').replace(/\D+/g, '');

/** poppler's pdftotext / pdfinfo when they are on PATH (they are on the owner's machines); null otherwise. */
function pdfToTextFallback(filePath: string): { text: string; pages: number } | null {
  try {
    const { execFileSync } = require('child_process') as typeof import('child_process');
    const text = execFileSync('pdftotext', ['-layout', filePath, '-'], { timeout: 20000, windowsHide: true }).toString('utf-8');
    let pages = 0;
    try {
      const info = execFileSync('pdfinfo', [filePath], { timeout: 20000, windowsHide: true }).toString('utf-8');
      pages = parseInt((info.match(/Pages:\s+(\d+)/) || [])[1] || '0', 10);
    } catch {
      /* page count stays unknown */
    }
    return text.trim() ? { text, pages } : null;
  } catch {
    return null;
  }
}

export async function checkResumePdf(filePath: string, opts: ResumeCheckOptions = {}): Promise<ResumeCheck> {
  const maxPages = opts.maxPages ?? 2;
  const minChars = opts.minChars ?? 800;
  const problems: string[] = [];
  let pages = 0;
  let text = '';
  try {
    const parsed = await pdfParse(fs.readFileSync(filePath));
    pages = parsed.numpages || 0;
    text = parsed.text || '';
  } catch (err: any) {
    problems.push(`PDF could not be read: ${String(err?.message || err).slice(0, 120)}`);
  }
  // pdf-parse's page count is unreliable on some writers; pdf-lib reads the page tree directly.
  if (!pages && fs.existsSync(filePath)) {
    try {
      const { PDFDocument } = require('pdf-lib') as typeof import('pdf-lib');
      pages = (await PDFDocument.load(fs.readFileSync(filePath), { ignoreEncryption: true })).getPageCount();
    } catch {
      /* keep 0 */
    }
  }
  // pdf-parse bundles an old pdf.js; when it reads nothing, poppler's pdftotext (if installed) is the second opinion.
  if (!text.trim() && fs.existsSync(filePath)) {
    const alt = pdfToTextFallback(filePath);
    if (alt) {
      text = alt.text;
      pages = pages || alt.pages;
      problems.length = 0;
    }
  }
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = flat.length;
  if (pages > maxPages) problems.push(`${pages} pages (the limit is ${maxPages})`);
  if (!problems.length && chars < minChars) problems.push(`text layer nearly empty (${chars} characters): an ATS parser would read almost nothing`);
  const garbled = (flat.match(/[�-]/g) || []).length;
  if (chars && garbled / chars > 0.005) problems.push(`garbled glyphs in the text layer (${garbled})`);
  const emailOk = opts.email ? flat.toLowerCase().includes(opts.email.toLowerCase()) : true;
  const phoneOk = opts.phone ? digits(flat).includes(digits(opts.phone).slice(-10)) : true;
  const contactOk = emailOk && phoneOk;
  if (!contactOk && chars) problems.push(`contact details not readable as text (${[!emailOk && 'email', !phoneOk && 'phone'].filter(Boolean).join(', ')})`);
  const keywords = jdKeywords(opts.jdText || '');
  const { matched, missing } = textCoverage(flat, keywords);
  const coverage = keywords.length >= 4 ? Math.round((matched.length / keywords.length) * 100) / 100 : null;
  return { ok: problems.length === 0, pages, chars, contactOk, coverage, matched, missing, problems, checkedAt: new Date().toISOString() };
}
