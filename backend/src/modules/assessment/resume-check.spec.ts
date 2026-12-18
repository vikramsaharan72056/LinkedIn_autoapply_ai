import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { checkResumePdf, jdKeywords, textCoverage } from './resume-check';

async function makePdf(lines: string[], pages = 1): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([595, 842]);
    lines.forEach((l, i) => page.drawText(l, { x: 50, y: 790 - i * 18, size: 11, font }));
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-rc-')), 'resume.pdf');
  fs.writeFileSync(file, await doc.save({ useObjectStreams: false }));
  return file;
}

describe('resume check', () => {
  const jd = 'We need Node.js, React, PostgreSQL and Kubernetes experience; AWS Lambda is a plus. Must know REST APIs.';

  it('extracts technology keyword groups from a posting', () => {
    expect(jdKeywords(jd)).toEqual(expect.arrayContaining(['node.js', 'react', 'postgresql', 'kubernetes', 'aws', 'lambda', 'rest']));
    expect(jdKeywords('We ship software.')).toEqual([]);
  });

  it('counts synonyms as coverage', () => {
    const { matched, missing } = textCoverage('Built NodeJS services on Postgres with ReactJS; deployed to Amazon EKS', ['node.js', 'react', 'postgresql', 'kubernetes']);
    expect(matched).toEqual(['node.js', 'react', 'postgresql']);
    expect(missing).toEqual(['kubernetes']);
  });

  it('passes a readable one-page PDF with contact details and reports keyword coverage', async () => {
    const file = await makePdf(['Vikram Singh', 'candidate@example.com | +91 9876500002', 'Node.js, React, PostgreSQL, REST APIs on AWS Lambda']);
    const r = await checkResumePdf(file, { email: 'candidate@example.com', phone: '+91 9876500002', jdText: jd, minChars: 20 });
    expect(r.ok).toBe(true);
    expect(r.pages).toBe(1);
    expect(r.contactOk).toBe(true);
    expect(r.missing).toEqual(['kubernetes']);
    expect(r.coverage).toBeGreaterThan(0.8);
  });

  it('fails a PDF over the page limit or without readable contact details', async () => {
    const three = await makePdf(['Some text on every page'], 3);
    const r1 = await checkResumePdf(three, { maxPages: 2, minChars: 5 });
    expect(r1.ok).toBe(false);
    expect(r1.problems[0]).toMatch(/3 pages/);
    const noContact = await makePdf(['Vikram Singh, Full Stack Engineer']);
    const r2 = await checkResumePdf(noContact, { email: 'candidate@example.com', phone: '9876500002', minChars: 5 });
    expect(r2.ok).toBe(false);
    expect(r2.contactOk).toBe(false);
  });

  it('reports an unreadable file as a problem instead of throwing', async () => {
    const r = await checkResumePdf(path.join(os.tmpdir(), 'does-not-exist.pdf'));
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/could not be read/);
  });
});
