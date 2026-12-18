import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { SettingsService } from '../settings/settings.service';
import { ProfileSyncerService } from '../profile-syncer/profile-syncer.service';

// pdf-parse has no bundled types that match its CJS export; require it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse: (buf: Buffer) => Promise<{ text: string }> = require('pdf-parse');

/**
 * Loads the master resume text that Claude assesses jobs against.
 *
 * Order: settings.assessment.masterResumePath (.txt) → same path with .pdf
 * (text extracted and cached next to it) → any *_Resume.txt in /resumes →
 * the profile text stored in the DB.
 */
@Injectable()
export class MasterResumeService {
  private readonly logger = new Logger(MasterResumeService.name);

  constructor(
    private readonly settingsService: SettingsService,
    private readonly profileSyncerService: ProfileSyncerService,
  ) {}

  resolvePath(p: string): string {
    return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
  }

  get resumesDir(): string {
    return path.resolve(process.cwd(), '..', 'resumes');
  }

  /** All resume variants available on disk (txt or pdf). */
  listVariants(): { name: string; txt?: string; pdf?: string }[] {
    if (!fs.existsSync(this.resumesDir)) return [];
    const map = new Map<string, { name: string; txt?: string; pdf?: string }>();
    for (const f of fs.readdirSync(this.resumesDir)) {
      const m = f.match(/^(.+)_Resume\.(txt|pdf)$/i);
      if (!m) continue;
      const entry = map.get(m[1]) || { name: m[1] };
      if (m[2].toLowerCase() === 'txt') entry.txt = path.join(this.resumesDir, f);
      else entry.pdf = path.join(this.resumesDir, f);
      map.set(m[1], entry);
    }
    return [...map.values()];
  }

  /**
   * Reads text from a file that claims to be a PDF. Some files in /resumes are
   * plain text saved with a .pdf extension (UTF-16 or UTF-8), so detect that
   * before handing the bytes to the PDF parser.
   */
  private async extractPdf(pdfPath: string): Promise<string> {
    const buf = fs.readFileSync(pdfPath);
    const clean = (t: string) => t.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      this.logger.warn(`${path.basename(pdfPath)} is UTF-16 text, not a PDF; reading it as text`);
      return clean(buf.toString('utf16le').replace(/^﻿/, ''));
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      this.logger.warn(`${path.basename(pdfPath)} is UTF-16BE text, not a PDF; reading it as text`);
      const swapped = Buffer.from(buf);
      swapped.swap16();
      return clean(swapped.toString('utf16le').replace(/^﻿/, ''));
    }
    if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      const asText = buf.toString('utf-8').replace(/^﻿/, '');
      const printable = asText.replace(/[^\x09\x0a\x0d\x20-\x7e -￿]/g, '').length / Math.max(1, asText.length);
      if (printable > 0.95) {
        this.logger.warn(`${path.basename(pdfPath)} is plain text, not a PDF; reading it as text`);
        return clean(asText);
      }
    }
    const parsed = await pdfParse(buf);
    return clean(parsed.text);
  }

  async getMasterResumeText(): Promise<{ text: string; source: string }> {
    const configured = this.resolvePath(this.settingsService.getRaw().assessment.masterResumePath);
    if (fs.existsSync(configured) && configured.toLowerCase().endsWith('.txt')) {
      return { text: fs.readFileSync(configured, 'utf-8'), source: configured };
    }
    const pdfPath = configured.replace(/\.txt$/i, '.pdf');
    if (fs.existsSync(pdfPath)) {
      try {
        const text = await this.extractPdf(pdfPath);
        if (text.length > 200) {
          try {
            fs.writeFileSync(pdfPath.replace(/\.pdf$/i, '.txt'), text, 'utf-8');
          } catch {
            /* cache is best-effort */
          }
          return { text, source: pdfPath };
        }
        this.logger.warn(`${pdfPath} yielded almost no text; falling back to resume variants`);
      } catch (err: any) {
        this.logger.warn(`Could not extract text from ${pdfPath} (${err.message}); falling back to resume variants`);
      }
    }
    const variants = this.listVariants();
    const withTxt = variants.filter((v) => v.txt);
    if (withTxt.length) {
      // Concatenate all variants so Claude sees the full picture.
      const text = withTxt
        .map((v) => `===== ${v.name} RESUME VARIANT =====\n${fs.readFileSync(v.txt!, 'utf-8')}`)
        .join('\n\n');
      return { text, source: withTxt.map((v) => path.basename(v.txt!)).join(', ') };
    }
    const dbText = await this.profileSyncerService.buildMasterResumeText();
    if (dbText) return { text: dbText, source: 'database profile' };
    throw new Error(
      `No master resume found. Put Master_Resume.txt or Master_Resume.pdf in ${this.resumesDir} or paste your resume in the Profile page.`,
    );
  }

  /** Text of every variant (used so Claude can pick the closest base). */
  async getAllVariantTexts(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const v of this.listVariants()) {
      try {
        if (v.txt) out[v.name] = fs.readFileSync(v.txt, 'utf-8');
        else if (v.pdf) out[v.name] = await this.extractPdf(v.pdf);
      } catch (err: any) {
        this.logger.warn(`Could not read ${v.name}: ${err.message}`);
      }
    }
    return out;
  }
}
