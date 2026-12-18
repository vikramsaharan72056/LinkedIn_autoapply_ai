import { Injectable, Logger } from '@nestjs/common';
import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage, RGB } from 'pdf-lib';
import * as fontkitModule from '@pdf-lib/fontkit';

// The plugin ships as CommonJS; take the default export when present, the module itself otherwise.
const fontkit = ((fontkitModule as any).default ?? fontkitModule) as Parameters<PDFDocument['registerFontkit']>[0];
import * as fs from 'fs';
import * as path from 'path';
import { TailoredResume } from './assessment.types';

/**
 * Tailored resume PDF, laid out like the owner's master resume (v8): bold "Role — Company" with the
 * dates on the right, an italic grey detail line, hanging bullets with bold highlights, one-line
 * education entries. Calibri (or Segoe UI / Arial) is embedded when the system has it; Helvetica
 * otherwise, in which case text is reduced to WinAnsi.
 */

// A4
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

/** The tailored resume must fit two pages (owner rule, enforced by the PDF check). */
export const MAX_PAGES = 2;

/** Type scale, margin and line height for one render attempt; the fit pass tightens these step by step. */
export interface LayoutProfile {
  scale: number;
  margin: number;
  lineHeight: number;
  label: string;
}
export const DEFAULT_PROFILE: LayoutProfile = { scale: 1, margin: 40, lineHeight: 1.3, label: 'normal' };

/**
 * The fit ladder: layout first (slightly smaller type, tighter leading, narrower margins), then content trimmed
 * to the brief's maxima (never below its minima), then both. Education is always kept whole.
 */
const FIT_STEPS: { profile: LayoutProfile; trim: 0 | 1 | 2 }[] = [
  { profile: DEFAULT_PROFILE, trim: 0 },
  { profile: { scale: 0.96, margin: 36, lineHeight: 1.25, label: 'tight' }, trim: 0 },
  { profile: { scale: 0.96, margin: 36, lineHeight: 1.25, label: 'tight' }, trim: 1 },
  { profile: { scale: 0.92, margin: 34, lineHeight: 1.22, label: 'tighter' }, trim: 1 },
  { profile: { scale: 0.92, margin: 34, lineHeight: 1.22, label: 'tighter' }, trim: 2 },
  { profile: { scale: 0.88, margin: 32, lineHeight: 1.2, label: 'tightest' }, trim: 2 },
];

/**
 * Trim a resume to the brief's maxima, keeping Claude's order (the most relevant items come first):
 * level 1 = at most 5 bullets for the two most recent roles and 3 for older ones, 3 projects with at most
 * 3 bullets, 7 skill groups with at most 10 items, 4 certifications; level 2 = 4 / 3 bullets, 3 projects
 * with 2 bullets, 6 groups with 8 items. Nothing drops below the completeness gate (3 / 2 bullets, 3 projects).
 */
export function trimToBrief(resume: TailoredResume, level: 1 | 2): TailoredResume {
  const recentMax = level === 1 ? 5 : 4;
  const olderMax = 3;
  const projectMax = 3;
  const projectBullets = level === 1 ? 3 : 2;
  const groupMax = level === 1 ? 7 : 6;
  const itemsMax = level === 1 ? 10 : 8;
  const out: TailoredResume = JSON.parse(JSON.stringify(resume));
  out.experience = (out.experience || []).map((e, i) => ({ ...e, bullets: (e.bullets || []).slice(0, i < 2 ? recentMax : olderMax) }));
  out.projects = (out.projects || []).slice(0, projectMax).map((p) => ({ ...p, bullets: (p.bullets || []).slice(0, projectBullets) }));
  out.skills = (out.skills || []).slice(0, groupMax).map((g) => ({ ...g, items: (g.items || []).slice(0, itemsMax) }));
  if (out.certifications) out.certifications = out.certifications.slice(0, 4);
  return out;
}

const INK: RGB = rgb(0.12, 0.12, 0.14);
const GREY: RGB = rgb(0.4, 0.4, 0.45);
const LINK: RGB = rgb(0.2, 0.25, 0.45);
const RULE: RGB = rgb(0.72, 0.72, 0.76);
const HEADER_RULE: RGB = rgb(0.22, 0.22, 0.26);

/** Helvetica (WinAnsi) cannot encode many unicode glyphs; normalise them. */
export function toWinAnsi(s: string): string {
  return (s || '')
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[•●▪‣⁃]/g, '-')
    .replace(/·/g, '-')
    .replace(/₹/g, 'Rs.')
    .replace(/ /g, ' ')
    .replace(/[^\x00-\xFF]/g, '');
}

/** Embedded fonts cover Latin plus common punctuation; anything else (emoji, CJK) is dropped. */
function toLatin(s: string): string {
  return (s || '')
    .replace(/₹/g, 'Rs.')
    .replace(/ /g, ' ')
    .replace(/[\u2028\u2029]/g, ' ')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF\u2010-\u2027\u2030-\u203A\u20AC\u2122]/g, '');
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  embedded: boolean;
}

interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: RGB;
}

/** Metrics worth bolding automatically when the assessment did not mark them: "1,000+ users", "60ms", "200+ Shopify stores". */
const METRIC =
  /(?<![\w\-/.])(\d[\d,.]*(?:\+|%|ms|x|k|K|M)?(?:\s+(?:users|documents|bills|stores|merchant stores|merchants|clients|customers|requests|records|tenants|APIs|integrations|tiers|services|teams|engineers|developers|countries|languages|endpoints|models|sources|pipelines|workflows|hours|days|weeks|months|years|rps|req\/s|QPS|TPS))?)(?![\w\-/])/g;

function isMetric(token: string): boolean {
  const t = token.trim();
  if (/^(19|20)\d\d$/.test(t)) return false; // a bare year
  if (/^\d{1,2}$/.test(t)) return false; // "4" alone
  return /[+%]|ms|x$|k$|K$|M$|[a-zA-Z]/.test(t) || /[,.]/.test(t) || t.length >= 3;
}

/** "**bold**" marks from the assessment plus automatic metric highlights. */
function richRuns(text: string, base: Omit<Run, 'text'> = {}): Run[] {
  const runs: Run[] = [];
  const parts = (text || '').split(/\*\*(.+?)\*\*/g);
  parts.forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 1) {
      runs.push({ ...base, text: part, bold: true });
      return;
    }
    let last = 0;
    for (const m of part.matchAll(METRIC)) {
      const idx = m.index ?? 0;
      if (!isMetric(m[0])) continue;
      if (idx > last) runs.push({ ...base, text: part.slice(last, idx) });
      runs.push({ ...base, text: m[0], bold: true });
      last = idx + m[0].length;
    }
    if (last < part.length) runs.push({ ...base, text: part.slice(last) });
  });
  return runs;
}

class Writer {
  private page!: PDFPage;
  private y = 0;
  /** Margin, content width, type scale and leading of this render (see LayoutProfile). */
  private readonly m: number;
  private readonly cw: number;
  private readonly k: number;
  private readonly lh: number;
  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    profile: LayoutProfile = DEFAULT_PROFILE,
  ) {
    this.m = profile.margin;
    this.cw = PAGE_W - profile.margin * 2;
    this.k = profile.scale;
    this.lh = profile.lineHeight;
    this.newPage();
  }

  private newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.y = PAGE_H - this.m;
  }

  private ensure(h: number) {
    if (this.y - h < this.m) this.newPage();
  }

  clean(s: string): string {
    return this.fonts.embedded ? toLatin(s) : toWinAnsi(s);
  }

  private fontFor(run: Run): PDFFont {
    if (run.bold) return this.fonts.bold;
    if (run.italic) return this.fonts.italic;
    return this.fonts.regular;
  }

  private width(text: string, font: PDFFont, size: number): number {
    try {
      return font.widthOfTextAtSize(text, size);
    } catch {
      return font.widthOfTextAtSize(toWinAnsi(text), size);
    }
  }

  private draw(text: string, x: number, y: number, size: number, font: PDFFont, color: RGB) {
    try {
      this.page.drawText(text, { x, y, size, font, color });
    } catch {
      this.page.drawText(toWinAnsi(text), { x, y, size, font, color });
    }
  }

  /** Word-wrap runs of mixed weight into lines; `firstWidth` lets the first line be narrower (a date sits on it). */
  private layout(runs: Run[], size: number, width: number, firstWidth = width): Run[][] {
    const lines: Run[][] = [];
    let line: Run[] = [];
    let lineW = 0;
    const limit = () => (lines.length === 0 ? firstWidth : width);
    const push = () => {
      lines.push(line);
      line = [];
      lineW = 0;
    };
    // A word wider than a whole line (a long URL) is cut into pieces that fit, so nothing runs past the margin.
    const pieces = (w: string, font: PDFFont, max: number): string[] => {
      if (this.width(w, font, size) <= max) return [w];
      const out: string[] = [];
      let cur = '';
      for (const ch of w) {
        if (cur && this.width(cur + ch, font, size) > max) {
          out.push(cur);
          cur = ch;
        } else cur += ch;
      }
      if (cur) out.push(cur);
      return out;
    };
    for (const run of runs) {
      const font = this.fontFor(run);
      const words = this.clean(run.text)
        .split(/(\s+)/)
        .filter((w) => w.length)
        .flatMap((w) => (/^\s+$/.test(w) ? [w] : pieces(w, font, Math.min(width, firstWidth))));
      for (const w of words) {
        const isSpace = /^\s+$/.test(w);
        if (isSpace && !line.length) continue; // no leading spaces on a line
        const ww = this.width(w, font, size);
        if (!isSpace && lineW + ww > limit() && line.length) {
          // drop a trailing space run before breaking
          const lastRun = line[line.length - 1];
          if (lastRun && /^\s+$/.test(lastRun.text)) line.pop();
          push();
        }
        const lastRun = line[line.length - 1];
        if (lastRun && lastRun.bold === run.bold && lastRun.italic === run.italic && lastRun.color === run.color) lastRun.text += w;
        else line.push({ ...run, text: w });
        lineW += ww;
      }
    }
    if (line.length) push();
    return lines;
  }

  private drawLine(line: Run[], x: number, size: number, color: RGB) {
    let cx = x;
    for (const run of line) {
      const font = this.fontFor(run);
      this.draw(run.text, cx, this.y - size, size, font, run.color || color);
      cx += this.width(run.text, font, size);
    }
  }

  paragraph(runs: Run[], opts: { size?: number; color?: RGB; x?: number; width?: number; lineHeight?: number; align?: 'left' | 'center'; after?: number } = {}) {
    const size = (opts.size ?? 9.6) * this.k;
    const lh = size * (opts.lineHeight ?? this.lh);
    const width = opts.width ?? this.cw;
    const x = opts.x ?? this.m;
    for (const line of this.layout(runs, size, width)) {
      this.ensure(lh);
      let lx = x;
      if (opts.align === 'center') {
        const lw = line.reduce((acc, r) => acc + this.width(r.text, this.fontFor(r), size), 0);
        lx = x + (width - lw) / 2;
      }
      this.drawLine(line, lx, size, opts.color ?? INK);
      this.y -= lh;
    }
    this.y -= opts.after ?? 0;
  }

  text(text: string, opts: { size?: number; bold?: boolean; italic?: boolean; color?: RGB; align?: 'left' | 'center'; after?: number; lineHeight?: number } = {}) {
    this.paragraph([{ text, bold: opts.bold, italic: opts.italic }], opts);
  }

  /** "•" with a hanging indent; bold highlights inside the text. */
  bullet(text: string, size = 9.6) {
    size *= this.k;
    const indent = 11;
    const lh = size * this.lh;
    const lines = this.layout(richRuns(text), size, this.cw - indent);
    lines.forEach((line, i) => {
      this.ensure(lh);
      if (i === 0) this.draw(this.fonts.embedded ? '•' : '-', this.m + 1, this.y - size, size, this.fonts.regular, INK);
      this.drawLine(line, this.m + indent, size, INK);
      this.y -= lh;
    });
  }

  heading(text: string) {
    this.ensure(30 * this.k);
    this.y -= 7 * this.k;
    this.draw(this.clean(text.toUpperCase()), this.m, this.y - 10 * this.k, 10.2 * this.k, this.fonts.bold, INK);
    this.y -= 13.5 * this.k;
    this.page.drawLine({ start: { x: this.m, y: this.y }, end: { x: PAGE_W - this.m, y: this.y }, thickness: 0.6, color: RULE });
    this.y -= 7 * this.k;
  }

  rule(thickness: number, color: RGB, gapAbove: number, gapBelow: number) {
    this.y -= gapAbove;
    this.page.drawLine({ start: { x: this.m, y: this.y }, end: { x: PAGE_W - this.m, y: this.y }, thickness, color });
    this.y -= gapBelow;
  }

  /**
   * Entry header: bold title on the left, small grey note (dates) on the right of the first line. The title
   * wraps inside the room the note leaves; a note wider than 40% of the line goes on its own line instead.
   */
  entry(title: string, note: string, size = 10.4) {
    size *= this.k;
    const lh = size * this.lh;
    const noteSize = 8.8 * this.k;
    const n = this.clean(note || '').trim();
    const nw = n ? this.width(n, this.fonts.regular, noteSize) : 0;
    const noteOnOwnLine = nw > this.cw * 0.4;
    const firstWidth = n && !noteOnOwnLine ? this.cw - nw - 16 : this.cw;
    const lines = this.layout([{ text: title, bold: true }], size, this.cw, firstWidth);
    this.ensure(lh * 3); // keep the header with at least the detail line and a bullet
    lines.forEach((line, i) => {
      this.ensure(lh);
      this.drawLine(line, this.m, size, INK);
      if (i === 0 && n && !noteOnOwnLine) this.draw(n, PAGE_W - this.m - nw, this.y - size + (size - noteSize) * 0.35, noteSize, this.fonts.regular, GREY);
      this.y -= lh;
    });
    if (n && noteOnOwnLine) {
      this.ensure(lh);
      this.draw(n, PAGE_W - this.m - nw, this.y - noteSize, noteSize, this.fonts.regular, GREY);
      this.y -= noteSize * 1.4;
    }
  }

  /** Italic grey detail line under an entry title (employment type, location, stack, URL). */
  detail(text: string) {
    if (!text?.trim()) return;
    this.paragraph([{ text, italic: true }], { size: 8.8, color: GREY, lineHeight: 1.3, after: 1 });
  }

  space(h: number) {
    this.y -= h * this.k;
  }
}

@Injectable()
export class ResumeBuilderService {
  private readonly logger = new Logger(ResumeBuilderService.name);

  get outputDir(): string {
    return path.resolve(process.cwd(), 'generated', 'resumes');
  }

  /** Calibri, then Segoe UI, then Arial from the system font folders; Helvetica when none is there. */
  private async loadFonts(doc: PDFDocument): Promise<Fonts> {
    const dirs = [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Fonts'), '/usr/share/fonts/truetype/crosextra', '/usr/share/fonts/truetype/dejavu'];
    const sets = [
      { regular: 'calibri.ttf', bold: 'calibrib.ttf', italic: 'calibrii.ttf' },
      { regular: 'Carlito-Regular.ttf', bold: 'Carlito-Bold.ttf', italic: 'Carlito-Italic.ttf' },
      { regular: 'segoeui.ttf', bold: 'segoeuib.ttf', italic: 'segoeuii.ttf' },
      { regular: 'arial.ttf', bold: 'arialbd.ttf', italic: 'ariali.ttf' },
      { regular: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf', italic: 'DejaVuSans-Oblique.ttf' },
    ];
    for (const dir of dirs) {
      for (const set of sets) {
        const files = [set.regular, set.bold, set.italic].map((f) => path.join(dir, f));
        if (!files.every((f) => fs.existsSync(f))) continue;
        try {
          doc.registerFontkit(fontkit);
          const [regular, bold, italic] = await Promise.all(files.map((f) => doc.embedFont(fs.readFileSync(f), { subset: true })));
          return { regular, bold, italic, embedded: true };
        } catch (err: any) {
          this.logger.warn(`Could not embed ${set.regular}: ${String(err.message).slice(0, 120)}`);
        }
      }
    }
    return {
      regular: await doc.embedFont(StandardFonts.Helvetica),
      bold: await doc.embedFont(StandardFonts.HelveticaBold),
      italic: await doc.embedFont(StandardFonts.HelveticaOblique),
      embedded: false,
    };
  }

  /** "Apr 2026 - Present (full-time, own product)" -> dates "Apr 2026 – Present", remark "full-time, own product". */
  private splitDuration(duration: string): { dates: string; remark: string } {
    const d = (duration || '').trim();
    const m = d.match(/^(.*?)\s*\((.*)\)\s*$/);
    const dates = (m ? m[1] : d).replace(/\s+-\s+/g, ' – ').replace(/\s+to\s+/gi, ' – ');
    const remark = m ? m[2].trim() : '';
    return { dates, remark: remark ? remark[0].toUpperCase() + remark.slice(1) : '' };
  }

  private stripUrl(u: string): string {
    return (u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  }

  async render(resume: TailoredResume, profile: LayoutProfile = DEFAULT_PROFILE): Promise<Uint8Array> {
    return (await this.renderCounted(resume, profile)).bytes;
  }

  /**
   * Fit the resume into MAX_PAGES: render with the normal layout, and when it runs over, walk the fit ladder
   * (tighter layout, then content trimmed to the brief's maxima) until it fits. Returns the bytes, the page
   * count, the step used and what was trimmed, so the caller can log it.
   */
  async renderFitted(resume: TailoredResume): Promise<{ bytes: Uint8Array; pages: number; step: string; trimmed: boolean }> {
    let last: { bytes: Uint8Array; pages: number; step: string; trimmed: boolean } | null = null;
    for (const s of FIT_STEPS) {
      const r = s.trim ? trimToBrief(resume, s.trim) : resume;
      const { bytes, pages } = await this.renderCounted(r, s.profile);
      last = { bytes, pages, step: `${s.profile.label}${s.trim ? ` + trim level ${s.trim}` : ''}`, trimmed: s.trim > 0 };
      if (pages <= MAX_PAGES) return last;
    }
    this.logger.warn(`Resume still ${last!.pages} pages after the whole fit ladder; writing the tightest version`);
    return last!;
  }

  private async renderCounted(resume: TailoredResume, profile: LayoutProfile): Promise<{ bytes: Uint8Array; pages: number }> {
    const doc = await PDFDocument.create();
    doc.setTitle(`${resume.name} - Resume`);
    doc.setAuthor(resume.name);
    const fonts = await this.loadFonts(doc);
    const w = new Writer(doc, fonts, profile);
    const sep = fonts.embedded ? ' · ' : ' | ';
    const dash = fonts.embedded ? ' — ' : ' - ';

    // ---- Header: name, headline, contact, links, thick rule
    w.text((resume.name || '').toUpperCase(), { size: 19, bold: true, align: 'center', lineHeight: 1.15, after: 2 });
    if (resume.headline) w.text(resume.headline, { size: 10.2, color: rgb(0.25, 0.25, 0.3), align: 'center', after: 1 });
    const c = resume.contact || ({} as TailoredResume['contact']);
    const contactLine = [c.phone, c.email, c.location].filter(Boolean).join(sep);
    const linksLine = [c.linkedin, c.github, c.portfolio].filter(Boolean).map((u) => this.stripUrl(u)).join(sep);
    if (contactLine) w.text(contactLine, { size: 8.8, color: GREY, align: 'center' });
    if (linksLine) w.text(linksLine, { size: 8.8, color: LINK, align: 'center' });
    w.rule(1.1, HEADER_RULE, 5, 2);

    // ---- Summary
    if (resume.summary) {
      w.heading('Professional Summary');
      w.paragraph(richRuns(resume.summary), { size: 9.6, lineHeight: 1.32, after: 2 });
    }

    // ---- Skills: bold category, regular items, continuation lines at the margin
    if (resume.skills?.length) {
      w.heading('Technical Skills');
      for (const group of resume.skills) {
        if (!group.items?.length) continue;
        w.paragraph([{ text: `${group.category}: `, bold: true }, { text: group.items.join(', ') }], { size: 9.4, lineHeight: 1.32 });
      }
      w.space(1);
    }

    // ---- Experience
    if (resume.experience?.length) {
      w.heading('Professional Experience');
      resume.experience.forEach((exp, i) => {
        const { dates, remark } = this.splitDuration(exp.duration);
        w.entry(`${exp.role}${exp.company ? `${dash}${exp.company}` : ''}`, dates);
        w.detail([remark, exp.location].filter(Boolean).join(sep));
        for (const b of exp.bullets || []) w.bullet(b);
        if (i < resume.experience.length - 1) w.space(6);
      });
    }

    // ---- Projects
    if (resume.projects?.length) {
      w.heading('Key Projects');
      resume.projects.forEach((p, i) => {
        w.entry(p.name, '');
        // "Brainerhub Solutions · Jan 2025 – Apr 2026 · github.com/... · NestJS · PostgreSQL", like the master.
        w.detail([(p as any).context, this.stripUrl(p.url), ...(p.tech || [])].filter(Boolean).join(sep));
        for (const b of p.bullets || []) w.bullet(b);
        if (i < resume.projects.length - 1) w.space(5);
      });
    }

    // ---- Education: one line each, bold degree
    if (resume.education?.length) {
      w.heading('Education');
      for (const e of resume.education) {
        const runs: Run[] = [];
        if (e.degree) runs.push({ text: e.degree, bold: true });
        const rest = [e.institution, e.year].filter(Boolean).join(sep);
        if (rest) runs.push({ text: `${e.degree ? sep : ''}${rest}`, bold: !e.degree });
        w.paragraph(runs, { size: 9.6, lineHeight: 1.35 });
      }
    }

    // ---- Certifications
    if (resume.certifications?.length) {
      w.heading('Certifications');
      for (const cert of resume.certifications) w.bullet(cert);
    }

    const pages = doc.getPageCount();
    return { bytes: await doc.save(), pages };
  }

  /** Renders and writes the PDF; returns the absolute path. */
  async build(resume: TailoredResume, jobLabel: { company: string; title: string; id: string }): Promise<string> {
    fs.mkdirSync(this.outputDir, { recursive: true });
    const fitted = await this.renderFitted(resume);
    const bytes = fitted.bytes;
    if (fitted.step !== DEFAULT_PROFILE.label) this.logger.log(`Resume for ${jobLabel.company} fitted to ${fitted.pages} page(s) with layout "${fitted.step}"`);
    // Recruiters see this file name on LinkedIn: "Vikram_Singh_Resume_Acme.pdf".
    const person = (resume.name || 'Resume').trim().split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1)).join('_');
    const company = (jobLabel.company || 'Company').replace(/[^A-Za-z0-9]+/g, '').slice(0, 24) || 'Company';
    const base = `${person}_Resume_${company}.pdf`;
    const file = path.join(this.outputDir, base);
    fs.writeFileSync(file, bytes);
    this.logger.log(`Tailored resume written: ${file} (${bytes.length} bytes)`);
    return file;
  }
}
