import { Injectable, Logger } from '@nestjs/common';
import { Locator, Page } from 'playwright';
import { BrowserService } from '../browser/browser.service';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ME = 'https://www.linkedin.com/in/me/';

export interface PositionChange {
  /** For an existing entry: text of its edit link, e.g. "AI Full Stack Engineer at BrainerHub Solutions". Omit with add=true for a new one. */
  match?: string;
  add?: boolean;
  title?: string;
  company?: string;
  /** Keep the organisation as free text instead of picking LinkedIn's suggested company page. */
  companyExact?: boolean;
  location?: string;
  locationType?: 'On-site' | 'Remote' | 'Hybrid';
  employmentType?: string;
  start?: { month: number; year: number };
  /** 'present' ticks "I am currently working in this role". */
  end?: { month: number; year: number } | 'present';
  description?: string;
  /** LinkedIn's "Notify network" toggle; off unless set. */
  notifyNetwork?: boolean;
}

export interface ProfilePlan {
  headline?: string;
  about?: string;
  positions?: PositionChange[];
}

export interface ApplyStep {
  section: string;
  status: 'saved' | 'dry-run' | 'skipped' | 'failed';
  detail: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface FormField {
  tag: string;
  type: string;
  id: string;
  name: string;
  label: string;
  value: string;
  maxlength: string;
  required: boolean;
}

/**
 * Editing the owner's own LinkedIn profile through the app. Every write goes through an explicit
 * plan the owner approved on the board; the diagnostics here open edit dialogs and close them
 * again without saving.
 */
@Injectable()
export class LinkedInProfileService {
  private readonly logger = new Logger(LinkedInProfileService.name);

  constructor(private readonly browserService: BrowserService) {}

  private takeView(): void {
    const free = !this.browserService.busy || this.browserService.busy === 'profile';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy}); try again in a minute`);
    this.browserService.acquire('profile');
  }

  private giveView(): void {
    this.browserService.release('profile');
  }

  private async open(url: string, force = false): Promise<Page> {
    const page = await this.browserService.getOrOpenLinkedInPage(url);
    // Compare paths exactly: /in/me/ must not be satisfied by /in/me/details/experience/ (the own profile also renders as /in/<slug>/).
    const want = new URL(url).pathname.replace(/\/$/, '');
    const have = new URL(page.url()).pathname.replace(/\/$/, '');
    const isMe = want === '/in/me' && /^\/in\/[^/]+$/.test(have) && !/^\/in\/me$/.test(have) && !/details|edit/.test(have);
    if (force || (have !== want && !isMe)) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await sleep(3500);
    // A "Discard changes?" prompt left by an earlier step would swallow the next click.
    const discard = page.locator('button:has-text("Discard"):visible').first();
    if ((await discard.count().catch(() => 0)) > 0) {
      await discard.click({ timeout: 3000 }).catch(() => undefined);
      await sleep(800);
    }
    return page;
  }

  /** Visible clickable controls whose label matches, with their position (dialogs and menus are position:fixed). */
  private async controls(page: Page, re: RegExp, scope?: Locator): Promise<{ label: string; tag: string; y: number }[]> {
    const root = scope || page.locator('body');
    return root
      .evaluate((el: Element, source: string) => {
        const rx = new RegExp(source, 'i');
        return Array.from(el.querySelectorAll('button, a, [role="button"]'))
          .filter((b) => {
            const r = (b as HTMLElement).getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          })
          .map((b) => ({ label: `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.trim().slice(0, 90), tag: b.tagName, y: Math.round((b as HTMLElement).getBoundingClientRect().top) }))
          .filter((c) => rx.test(c.label));
      }, re.source)
      .catch(() => []);
  }

  /** The open dialog, if any (the app may render it without a dialog role, so fall back to the largest fixed overlay). */
  private dialog(page: Page): Locator {
    return page.locator('[role="dialog"], .artdeco-modal, [aria-modal="true"]').last();
  }

  private async fields(scope: Locator): Promise<FormField[]> {
    return scope
      .evaluate((el: Element) =>
        Array.from(el.querySelectorAll('input, textarea, select, [contenteditable="true"]'))
          .filter((f) => {
            const r = (f as HTMLElement).getBoundingClientRect();
            return r.width > 0 && r.height > 0 && (f as HTMLInputElement).type !== 'hidden';
          })
          .map((f) => {
            const id = f.getAttribute('id') || '';
            const byFor = id ? (el.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent || '') : '';
            const wrapLabel = f.closest('label')?.textContent || '';
            const label = (f.getAttribute('aria-label') || byFor || wrapLabel || f.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
            const value = (f as HTMLInputElement).value ?? (f as HTMLElement).innerText ?? '';
            return {
              tag: f.tagName,
              type: f.getAttribute('type') || f.getAttribute('role') || '',
              id: id.slice(0, 60),
              name: (f.getAttribute('name') || '').slice(0, 40),
              label: `${label}${f.getAttribute('placeholder') && f.getAttribute('placeholder') !== label ? ` [placeholder: ${(f.getAttribute('placeholder') || '').slice(0, 40)}]` : ''}${byFor && byFor.trim() !== label ? ` [label: ${byFor.replace(/\s+/g, ' ').trim().slice(0, 40)}]` : ''}`,
              value: String(value).replace(/\s+/g, ' ').trim().slice(0, 120),
              maxlength: f.getAttribute('maxlength') || '',
              required: f.getAttribute('aria-required') === 'true' || (f as HTMLInputElement).required === true,
            };
          }),
      )
      .catch(() => []);
  }

  /** Close whatever dialog or form is open without saving; answer a "Discard changes?" prompt with Discard. */
  private async dismiss(page: Page): Promise<void> {
    const dlg = this.dialog(page);
    const scope = (await dlg.count().catch(() => 0)) > 0 ? dlg : page.locator('body');
    const close = scope.locator('button[aria-label="Dismiss"]:visible, button[aria-label="Close"]:visible, button:has-text("Cancel"):visible').first();
    if ((await close.count().catch(() => 0)) > 0) await close.click({ timeout: 3000 }).catch(() => undefined);
    else await page.keyboard.press('Escape').catch(() => undefined);
    await sleep(800);
    const discard = page.locator('button:has-text("Discard"):visible').first();
    if ((await discard.count().catch(() => 0)) > 0) await discard.click({ timeout: 3000 }).catch(() => undefined);
    await sleep(500);
  }

  /** Diagnostics: how a form field with this label is wired (labels, ids, geometry, what Playwright's label matching sees). */
  private async probeLabel(page: Page, label: string): Promise<Record<string, any>> {
    const dom = await page
      .evaluate((text: string) => {
        const rx = new RegExp('^\\s*' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const box = (e: Element | null) => {
          if (!e) return null;
          const r = (e as HTMLElement).getBoundingClientRect();
          const cs = getComputedStyle(e);
          return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), display: cs.display, visibility: cs.visibility, opacity: cs.opacity };
        };
        const labels = Array.from(document.querySelectorAll('label')).filter((l) => rx.test((l.textContent || '').replace(/\s+/g, ' ').trim()));
        return labels.slice(0, 6).map((l) => {
          const forId = l.getAttribute('for');
          const ctl = forId ? document.getElementById(forId) : l.querySelector('input, select, textarea');
          return { labelText: (l.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60), forId, labelBox: box(l), control: ctl ? { tag: ctl.tagName, id: ctl.id, type: ctl.getAttribute('type'), box: box(ctl), ariaHidden: ctl.closest('[aria-hidden="true"]') !== null, inDialog: ctl.closest('[role="dialog"]') !== null } : null };
        });
      }, label)
      .catch((err: any) => ({ error: String(err.message) }));
    const pw = page.getByLabel(label, { exact: false });
    const n = Math.min(await pw.count().catch(() => 0), 6);
    const pwInfo: any[] = [];
    for (let i = 0; i < n; i++) pwInfo.push({ visible: await pw.nth(i).isVisible().catch(() => null), box: await pw.nth(i).boundingBox().catch(() => null), tag: await pw.nth(i).evaluate((e) => e.tagName).catch(() => null) });
    return { dom, playwright: { count: await pw.count().catch(() => 0), matches: pwInfo } };
  }

  /** Diagnostics: every button whose text or aria-label is this word, as the DOM and as Playwright see it. */
  private async probeButton(page: Page, text: string): Promise<Record<string, any>> {
    const dom = await page
      .evaluate((t: string) => {
        const rx = new RegExp('^\\s*' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i');
        return Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]'))
          .filter((b) => rx.test((b.textContent || '').replace(/\s+/g, ' ')) || rx.test(b.getAttribute('aria-label') || ''))
          .slice(0, 8)
          .map((b) => {
            const r = (b as HTMLElement).getBoundingClientRect();
            const cs = getComputedStyle(b);
            let hiddenAncestor = '';
            for (let el: Element | null = b; el; el = el.parentElement) {
              const s = getComputedStyle(el);
              if (s.display === 'none' || s.visibility === 'hidden' || el.getAttribute('aria-hidden') === 'true') {
                hiddenAncestor = `${el.tagName}.${(el.className || '').toString().slice(0, 30)} (${s.display}/${s.visibility}/aria-hidden=${el.getAttribute('aria-hidden')})`;
                break;
              }
            }
            return { tag: b.tagName, text: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), aria: (b.getAttribute('aria-label') || '').slice(0, 40), type: b.getAttribute('type'), disabled: (b as HTMLButtonElement).disabled, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, display: cs.display, visibility: cs.visibility, opacity: cs.opacity, inDialog: !!b.closest('[role="dialog"], [aria-modal="true"]'), hiddenAncestor };
          });
      }, text)
      .catch((err: any) => ({ error: String(err.message) }));
    const sels = [`button:text-matches("^\\s*${text}\\s*$", "i")`, `button:text-matches("^\\s*${text}\\s*$", "i"):visible`, `button:has-text("${text}")`, `button[aria-label="${text}"]`, `[role="dialog"] button:has-text("${text}")`];
    const pw: Record<string, any> = {};
    for (const s of sels) {
      const loc = page.locator(s);
      const n = await loc.count().catch(() => -1);
      pw[s] = { count: n, firstVisible: n > 0 ? await loc.first().isVisible().catch(() => null) : null, lastVisible: n > 0 ? await loc.last().isVisible().catch(() => null) : null };
    }
    return { dom, playwright: pw };
  }

  /** Diagnostics: every checkbox / switch on the page, visible or not, with its label and state (the "Notify network" toggle hides its input). */
  private async probeToggles(page: Page): Promise<Record<string, any>[]> {
    return page
      .evaluate(() => {
        const out: Record<string, any>[] = [];
        for (const e of Array.from(document.querySelectorAll('input[type="checkbox"], [role="switch"], [role="checkbox"], button[aria-pressed]'))) {
          const id = e.getAttribute('id') || '';
          const lab = (id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : '') || e.closest('label')?.textContent || e.getAttribute('aria-label') || '';
          const r = (e as HTMLElement).getBoundingClientRect();
          const near = (e.parentElement?.parentElement?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          out.push({ tag: e.tagName, role: e.getAttribute('role') || '', id: id.slice(0, 40), label: lab.replace(/\s+/g, ' ').trim().slice(0, 60), near, checked: (e as HTMLInputElement).checked, ariaChecked: e.getAttribute('aria-checked'), ariaPressed: e.getAttribute('aria-pressed'), rect: { w: Math.round(r.width), h: Math.round(r.height) } });
        }
        return out.slice(0, 20);
      })
      .catch(() => []);
  }

  // ------------------------------------------------------------------ applying an approved plan

  /** Replace the text of a contenteditable editor (headline, about, description): select all, delete, type line by line. */
  private async setEditor(page: Page, box: Locator, text: string): Promise<void> {
    await box.click({ timeout: 5000 });
    // Clear: select the editor's whole content with a DOM range and delete it; the editor only updates
    // its state through key events, so fall back to Ctrl+A / Backspace if anything is left.
    for (let attempt = 0; attempt < 3 && (await this.editorText(box)).length > 0; attempt++) {
      if (attempt === 0) {
        await box.evaluate((el) => {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          sel?.removeAllRanges();
          sel?.addRange(range);
        });
        await page.keyboard.press('Delete');
      } else {
        await box.click({ timeout: 3000 }).catch(() => undefined);
        await page.keyboard.press('Control+A');
        await page.keyboard.press('Backspace');
      }
      await sleep(300);
    }
    const lines = text.replace(/\r/g, '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await page.keyboard.insertText(lines[i]);
      if (i < lines.length - 1) await page.keyboard.press('Enter');
    }
    await sleep(400);
  }

  private async editorText(box: Locator): Promise<string> {
    return ((await box.innerText().catch(() => '')) || '').replace(/\r/g, '').trim();
  }

  private norm(t: string): string {
    return t.replace(/\s+/g, ' ').trim();
  }

  /** Save the open form or dialog and wait for it to go away; returns an error text if the app shows one. */
  private async save(page: Page): Promise<string> {
    const dlg = this.dialog(page);
    let scope = (await dlg.count().catch(() => 0)) > 0 ? dlg : page.locator('body');
    // Note: Playwright's :text-matches() finds nothing in this app; role + name regex does.
    const findSave = (s: Locator) => s.getByRole('button', { name: /^\s*save\s*$/i }).last();
    let saveBtn = findSave(scope);
    if ((await saveBtn.count().catch(() => 0)) === 0) {
      // The app's dialog element can be an empty shell beside the real form; look at the whole page.
      scope = page.locator('body');
      saveBtn = findSave(scope);
    }
    if ((await saveBtn.count().catch(() => 0)) === 0) return 'No Save button on the form';
    await saveBtn.click({ timeout: 5000 }).catch(async () => saveBtn.dispatchEvent('click'));
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await sleep(700);
      // LinkedIn's success toast ("Your save was successful.") is a role=alert too.
      const alert = this.norm(await scope.locator('[role="alert"]:visible, .artdeco-inline-feedback--error:visible').first().innerText().catch(() => ''));
      if (alert && /success|saved/i.test(alert)) return '';
      if (alert) return alert.slice(0, 200);
      const stillOpen = (await saveBtn.count().catch(() => 0)) > 0 && (await saveBtn.isVisible().catch(() => false));
      if (!stillOpen) return '';
    }
    return 'The form did not close after Save';
  }

  /** Apply an approved plan through the app. dryRun (the default) fills every form, reports what it would save, and discards. */
  async applyPlan(plan: ProfilePlan, opts: { dryRun?: boolean; sections?: string[] } = {}): Promise<{ dryRun: boolean; steps: ApplyStep[] }> {
    const dryRun = opts.dryRun !== false;
    const want = (...keys: string[]) => !opts.sections || keys.some((k) => opts.sections!.includes(k));
    const steps: ApplyStep[] = [];
    this.takeView();
    try {
      if (plan.headline && want('headline')) steps.push(await this.applyIntro(plan.headline, dryRun));
      if (plan.about && want('about')) steps.push(await this.applyAbout(plan.about, dryRun));
      for (const [i, pos] of (plan.positions || []).entries()) {
        const key = pos.add ? `add:${pos.company || i}` : `position:${pos.match || i}`;
        if (!want('positions', key)) continue;
        steps.push(await this.applyPosition(pos, dryRun));
      }
    } finally {
      this.giveView();
    }
    this.logger.log(`Profile plan ${dryRun ? 'dry run' : 'applied'}: ${steps.map((s) => `${s.section}=${s.status}`).join(', ')}`);
    return { dryRun, steps };
  }

  private async applyIntro(headline: string, dryRun: boolean): Promise<ApplyStep> {
    const section = 'headline';
    let page: Page | null = null;
    try {
      page = await this.open(ME, true);
      const editLink = page.locator('[aria-label="Edit profile" i]:visible').first();
      await editLink.waitFor({ state: 'visible', timeout: 15000 });
      await editLink.scrollIntoViewIfNeeded().catch(() => undefined);
      await editLink.click({ timeout: 5000 });
      await sleep(2500);
      // The headline editor is the first text box in the intro dialog (the name fields are plain inputs).
      const box = page.locator('div[role="textbox"][contenteditable="true"]:visible').first();
      await box.waitFor({ state: 'visible', timeout: 8000 });
      const before = await this.editorText(box);
      await this.setEditor(page, box, headline);
      const after = await this.editorText(box);
      if (this.norm(after) !== this.norm(headline)) {
        await this.dismiss(page);
        return { section, status: 'failed', detail: `Editor shows "${after.slice(0, 80)}" instead of the new headline` };
      }
      if (dryRun) {
        await this.dismiss(page);
        return { section, status: 'dry-run', detail: `would replace "${before.slice(0, 60)}..." with ${after.length}/220 characters` };
      }
      const err = await this.save(page);
      if (err) {
        await this.dismiss(page);
        return { section, status: 'failed', detail: err };
      }
      return { section, status: 'saved', detail: `${after.length}/220 characters` };
    } catch (err: any) {
      if (page) await this.dismiss(page).catch(() => undefined);
      return { section, status: 'failed', detail: String(err.message).slice(0, 200) };
    }
  }

  private async applyAbout(about: string, dryRun: boolean): Promise<ApplyStep> {
    const section = 'about';
    let page: Page | null = null;
    try {
      page = await this.open(ME, true);
      const editLink = page.locator('[aria-label="Edit about" i]:visible').first();
      await editLink.waitFor({ state: 'visible', timeout: 15000 });
      await editLink.scrollIntoViewIfNeeded().catch(() => undefined);
      await editLink.click({ timeout: 5000 });
      await sleep(2500);
      const box = page.locator('div[role="textbox"][contenteditable="true"]:visible, textarea[aria-label="About"]:visible').first();
      await box.waitFor({ state: 'visible', timeout: 8000 });
      const before = await this.editorText(box);
      await this.setEditor(page, box, about);
      const after = await this.editorText(box);
      if (this.norm(after) !== this.norm(about)) {
        await this.dismiss(page);
        return { section, status: 'failed', detail: `Editor text differs (${after.length} vs ${about.length} characters)` };
      }
      if (dryRun) {
        await this.dismiss(page);
        return { section, status: 'dry-run', detail: `would replace ${before.length} characters with ${after.length}` };
      }
      const err = await this.save(page);
      if (err) {
        await this.dismiss(page);
        return { section, status: 'failed', detail: err };
      }
      return { section, status: 'saved', detail: `${after.length} characters` };
    } catch (err: any) {
      if (page) await this.dismiss(page).catch(() => undefined);
      return { section, status: 'failed', detail: String(err.message).slice(0, 200) };
    }
  }

  private async applyPosition(pos: PositionChange, dryRun: boolean): Promise<ApplyStep> {
    const section = pos.add ? `add position: ${pos.title} at ${pos.company}` : `position: ${pos.match}`;
    let page: Page | null = null;
    try {
      page = await this.open('https://www.linkedin.com/in/me/details/experience/', true);
      if (pos.add) {
        await page.locator('button[aria-label*="Add a position" i]:visible, button:has-text("Add a position"):visible').first().click({ timeout: 5000 });
        await sleep(1500);
        // The button opens a small menu: "Add role" / "Add career break" (older builds say "Add position").
        const item = page.locator('[role="menuitem"]:visible, [role="menu"] *:visible, li:visible, div[role="button"]:visible, button:visible, a:visible').filter({ hasText: /^\s*Add (role|position)\s*$/i }).last();
        if ((await item.count().catch(() => 0)) > 0) await item.click({ timeout: 4000 }).catch(() => undefined);
      } else {
        const link = page.locator(`a[aria-label*="${(pos.match || '').replace(/"/g, '')}" i]:visible`).first();
        if ((await link.count().catch(() => 0)) === 0) return { section, status: 'failed', detail: `No edit link matching "${pos.match}"` };
        await link.click({ timeout: 5000 });
      }
      await sleep(3000);
      const form = page.locator('body');
      // The app renders hidden layout duplicates of the form, so resolve a field through its VISIBLE label
      // (label[for] -> #id); getByLabel alone can land on the hidden copy.
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // The edit form and the "add role" form label the same fields differently (placeholder "Role title"
      // vs "Example: Senior Product Manager", checkbox "I am currently working in this role" vs "I currently
      // work here"), so every lookup takes a list of alternatives.
      const resolveOne = async (label: string): Promise<Locator | null> => {
        // 1. a visible control whose own aria-label or placeholder starts with the text
        const safe = label.replace(/"/g, '');
        const byAria = page!.locator(`:is(input, select, textarea, [role="textbox"], [role="checkbox"]):is([aria-label^="${safe}" i], [placeholder^="${safe}" i]):visible`).first();
        if ((await byAria.count().catch(() => 0)) > 0) return byAria;
        // 2. a <label for> whose control is visible (the label itself may have no box, e.g. display:contents)
        const labels = form.locator('label').filter({ hasText: new RegExp(`^\\s*${esc(label)}`, 'i') });
        const ln = Math.min(await labels.count().catch(() => 0), 6);
        for (let i = 0; i < ln; i++) {
          const forId = await labels.nth(i).getAttribute('for').catch(() => null);
          if (!forId) continue;
          const ctl = page!.locator(`[id="${forId}"]`).first();
          if (await ctl.isVisible().catch(() => false)) return ctl;
        }
        // 3. whatever Playwright's label matching finds among visible controls
        const any = form.getByLabel(label, { exact: false });
        const n = Math.min(await any.count().catch(() => 0), 6);
        for (let i = 0; i < n; i++) if (await any.nth(i).isVisible().catch(() => false)) return any.nth(i);
        return null;
      };
      const resolve = async (labels: string | string[]): Promise<Locator> => {
        const list = Array.isArray(labels) ? labels : [labels];
        for (const l of list) {
          const found = await resolveOne(l);
          if (found) return found;
        }
        return form.getByLabel(list[0], { exact: false }).first();
      };
      // The form is a separate page in the app; wait for it, and say where we ended up if it never shows.
      const TITLE = ['Role title', 'Example: Senior Product Manager', 'Job title'];
      const COMPANY = ['Organization name', 'Example: Microsoft', 'Organization'];
      const LOCATION = ['City, region, or Remote', 'City or region', 'Location'];
      const CURRENT = ['I am currently working', 'I currently work here'];
      const ready = await (await resolve(TITLE)).waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
      if (!ready) {
        const where = page.url();
        const seen = (await this.controls(page, /add|edit|save|dismiss|discard|position|career/i)).map((c) => c.label).slice(0, 10).join(' | ');
        await this.dismiss(page);
        return { section, status: 'failed', detail: `The position form did not open (page: ${where.slice(0, 90)}; controls: ${seen.slice(0, 220)})` };
      }
      const changes: string[] = [];
      const nameOf = (labels: string | string[]) => (Array.isArray(labels) ? labels[labels.length - 1] : labels);
      const setInput = async (labels: string | string[], value?: string) => {
        if (value === undefined) return;
        const input = await resolve(labels);
        await input.waitFor({ state: 'visible', timeout: 8000 });
        const before = await input.inputValue().catch(() => '');
        if (before.trim() === value.trim()) return;
        await input.fill(value, { timeout: 5000 });
        changes.push(`${nameOf(labels)}: "${before}" -> "${value}"`);
      };
      const setSelect = async (labels: string | string[], optionLabel?: string) => {
        if (optionLabel === undefined) return;
        const sel = await resolve(labels);
        await sel.waitFor({ state: 'visible', timeout: 8000 });
        const before = await sel.evaluate((e: HTMLSelectElement) => e.options[e.selectedIndex]?.text || '').catch(() => '');
        if (before.trim().toLowerCase() === optionLabel.trim().toLowerCase()) return;
        const options: string[] = await sel.evaluate((e: HTMLSelectElement) => Array.from(e.options).map((o) => o.text.trim())).catch(() => []);
        const match = options.find((o) => o.toLowerCase() === optionLabel.trim().toLowerCase());
        if (!match) throw new Error(`${nameOf(labels)}: no option "${optionLabel}" (choices: ${options.filter(Boolean).join(', ').slice(0, 160)})`);
        await sel.selectOption({ label: match }, { timeout: 5000 });
        changes.push(`${nameOf(labels)}: "${before}" -> "${match}"`);
      };
      const pickSuggestion = async (mustContain: string) => {
        await sleep(1200);
        const suggestion = page!.locator('[role="listbox"] [role="option"]:visible, [role="option"]:visible').first();
        const text = (await suggestion.count().catch(() => 0)) > 0 ? ((await suggestion.innerText().catch(() => '')) || '').toLowerCase() : '';
        if (text && text.includes(mustContain.toLowerCase().slice(0, 8))) await suggestion.click({ timeout: 3000 }).catch(() => undefined);
        else await page!.keyboard.press('Escape').catch(() => undefined);
      };
      await setInput(TITLE, pos.title);
      await setInput(COMPANY, pos.company);
      if (pos.company && changes.some((c) => c.startsWith(nameOf(COMPANY)))) {
        // Free text wanted: close the typeahead without picking a company page.
        if (pos.companyExact) {
          await sleep(1000);
          await page.keyboard.press('Escape').catch(() => undefined);
        } else await pickSuggestion(pos.company);
      }
      await setSelect('Employment type', pos.employmentType);
      await setInput(LOCATION, pos.location);
      if (pos.location && changes.some((c) => c.startsWith(nameOf(LOCATION)))) await pickSuggestion(pos.location.split(',')[0]);
      await setSelect('Location type', pos.locationType);
      const current = await resolve(CURRENT);
      const hasCurrent = (await current.count().catch(() => 0)) > 0;
      if (pos.end === 'present') {
        if (hasCurrent && !(await current.isChecked().catch(() => false))) {
          await current.check({ timeout: 4000 }).catch(() => undefined);
          changes.push('End: Present');
        }
      } else if (pos.end) {
        if (hasCurrent && (await current.isChecked().catch(() => false))) {
          await current.uncheck({ timeout: 4000 }).catch(() => undefined);
          changes.push('End: no longer current');
        }
        await setSelect('End month', MONTHS[pos.end.month - 1]);
        await setSelect('End year', String(pos.end.year));
      }
      if (pos.start) {
        await setSelect('Start month', MONTHS[pos.start.month - 1]);
        await setSelect('Start year', String(pos.start.year));
      }
      if (pos.description !== undefined) {
        const box = form.locator('div[role="textbox"][contenteditable="true"]:visible').last();
        await box.waitFor({ state: 'visible', timeout: 8000 });
        const before = await this.editorText(box);
        if (this.norm(before) !== this.norm(pos.description)) {
          await this.setEditor(page, box, pos.description);
          const after = await this.editorText(box);
          if (this.norm(after) !== this.norm(pos.description)) {
            await this.dismiss(page);
            return { section, status: 'failed', detail: `Description editor differs (${after.length} vs ${pos.description.length} characters)` };
          }
          changes.push(`Description: ${before.length} -> ${after.length} characters`);
        }
      }
      if (!changes.length) {
        await this.dismiss(page);
        return { section, status: 'skipped', detail: 'already up to date' };
      }
      // "Notify network" is on by default on position forms; keep it off unless the plan asks for it.
      // The control is a zero-size input[role=switch]; its label is the clickable part.
      const toggle = form.locator('input[role="switch"], input[type="checkbox"][role="switch"]').first();
      if ((await toggle.count().catch(() => 0)) > 0) {
        const on = await toggle.isChecked().catch(() => false);
        const wantOn = !!pos.notifyNetwork;
        if (on !== wantOn) {
          const id = await toggle.getAttribute('id').catch(() => null);
          const lab = id ? form.locator(`label[for="${id}"]`).first() : null;
          const state = async () => toggle.isChecked().catch(() => on);
          // Three ways to flip a hidden switch input: a native click on the input, a click on its label, Space while focused.
          const attempts: (() => Promise<void>)[] = [
            async () => toggle.evaluate((e: HTMLInputElement) => e.click()),
            async () => {
              if (lab && (await lab.count().catch(() => 0)) > 0) await lab.click({ timeout: 3000, force: true });
            },
            async () => {
              await toggle.focus().catch(() => undefined);
              await page!.keyboard.press('Space');
            },
          ];
          for (const attempt of attempts) {
            await attempt().catch(() => undefined);
            await sleep(500);
            if ((await state()) === wantOn) break;
          }
          if ((await state()) !== wantOn) throw new Error(`Could not switch "Notify network" ${wantOn ? 'on' : 'off'}`);
          changes.push(`Notify network: ${wantOn ? 'on' : 'off'}`);
        }
      } else if (!pos.notifyNetwork) {
        throw new Error('The "Notify network" switch was not found on the form; stopping rather than risk a network notification');
      }
      if (dryRun) {
        await this.dismiss(page);
        return { section, status: 'dry-run', detail: changes.join('; ').slice(0, 600) };
      }
      const err = await this.save(page);
      if (err) {
        await this.dismiss(page);
        return { section, status: 'failed', detail: err };
      }
      return { section, status: 'saved', detail: changes.join('; ').slice(0, 600) };
    } catch (err: any) {
      if (page) await this.dismiss(page).catch(() => undefined);
      return { section, status: 'failed', detail: String(err.message).slice(0, 200) };
    }
  }

  /**
   * Diagnostics, saves nothing: list the edit controls on a profile page, or open one edit dialog
   * (matched by label) and describe its form, then close it again.
   */
  async debugEdit(opts: { url?: string; open?: string; then?: string; probeLabel?: string; probeButton?: string; probeToggles?: boolean }): Promise<Record<string, any>> {
    this.takeView();
    try {
      const page = await this.open(opts.url || ME);
      const editControls = await this.controls(page, /edit|add|pencil/i);
      if (!opts.open) return { url: page.url(), editControls: editControls.slice(0, 40) };
      const wanted = opts.open.replace(/"/g, '');
      const re = new RegExp(`^\\s*${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
      // Exact label first ("Edit profile" must not pick "Edit profile language"), then a contains match, then visible text.
      const exact = page.locator(`[aria-label="${wanted}" i]:visible`).first();
      const contains = page.locator(`[aria-label*="${wanted}" i]:visible`).first();
      const byText = page.locator('button:visible, a:visible, [role="button"]:visible').filter({ hasText: re }).first();
      const target = (await exact.count().catch(() => 0)) > 0 ? exact : (await contains.count().catch(() => 0)) > 0 ? contains : byText;
      if ((await target.count().catch(() => 0)) === 0) return { url: page.url(), error: `No control matching ${opts.open}`, editControls: editControls.slice(0, 40) };
      await target.scrollIntoViewIfNeeded().catch(() => undefined);
      await target.click({ timeout: 5000 }).catch(async () => target.dispatchEvent('click'));
      await sleep(2500);
      if (opts.then) {
        // A follow-up click on a menu item that the first click revealed (e.g. "Add role").
        const item = page.locator('[role="menuitem"]:visible, [role="menu"] *:visible, li:visible, div[role="button"]:visible, button:visible, a:visible').filter({ hasText: new RegExp(`^\\s*${opts.then.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') }).last();
        if ((await item.count().catch(() => 0)) > 0) await item.click({ timeout: 4000 }).catch(() => undefined);
        await sleep(3000);
      }
      const dlg = this.dialog(page);
      const hasDialog = (await dlg.count().catch(() => 0)) > 0;
      // The app's dialog element is sometimes an empty shell beside the real form; fall back to the whole page.
      let scope = hasDialog ? dlg : page.locator('body');
      let fields = await this.fields(scope);
      if (!fields.length) {
        scope = page.locator('body');
        fields = await this.fields(scope);
      }
      const title = hasDialog ? ((await dlg.locator('h1, h2, h3').first().innerText().catch(() => '')) || '').trim().slice(0, 80) : '';
      const result = {
        url: page.url(),
        hasDialog,
        title,
        fields,
        buttons: (await this.controls(page, /save|cancel|dismiss|close|discard|add|delete|next|back/i, scope)).slice(0, 20),
        text: ((await scope.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 600),
        probe: opts.probeLabel ? await this.probeLabel(page, opts.probeLabel) : undefined,
        buttonProbe: opts.probeButton ? await this.probeButton(page, opts.probeButton) : undefined,
        toggles: opts.probeToggles ? await this.probeToggles(page) : undefined,
      };
      await this.dismiss(page);
      return result;
    } finally {
      this.giveView();
    }
  }
}
