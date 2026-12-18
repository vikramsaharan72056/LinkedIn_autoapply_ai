import { Locator, Page } from 'playwright';

/** One question on an external application form, as read from the page. */
export interface FormField {
  /** data-aa attribute value set on the control (or the group container). */
  id: string;
  type: 'text' | 'email' | 'tel' | 'url' | 'number' | 'date' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'checkbox-group' | 'yesno' | 'typeahead' | 'file';
  label: string;
  required: boolean;
  options?: string[];
  placeholder?: string;
  maxLength?: number;
  /** Already has a value (left alone unless we have a better one). */
  filled?: boolean;
}

/**
 * Read every visible question on the page (or inside `scope`): text-like inputs, textareas, selects, radio and
 * checkbox groups, Yes/No button pairs, typeahead comboboxes and file inputs. Each gets a data-aa id to fill it by.
 */
export async function readFields(page: Page, scope = 'body'): Promise<FormField[]> {
  return page.evaluate((scopeSel) => {
    const root = document.querySelector(scopeSel) || document.body;
    const vis = (el: Element) => !!((el as HTMLElement).offsetWidth || (el as HTMLElement).offsetHeight || el.getClientRects().length);
    const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
    let n = 0;
    const tag = (el: Element) => {
      let id = el.getAttribute('data-aa');
      if (!id) {
        id = `f${Date.now().toString(36)}${n++}`;
        el.setAttribute('data-aa', id);
      }
      return id;
    };
    const textOf = (el: Element | null) => clean((el as HTMLElement | null)?.innerText || el?.textContent);
    /** The question text for a control: label[for], aria-labelledby, aria-label, or the nearest field container's label/legend. */
    const labelOf = (el: Element): string => {
      const id = el.getAttribute('id');
      if (id) {
        const l = root.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (l && textOf(l)) return textOf(l);
      }
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const t = by
          .split(/\s+/)
          .map((x) => textOf(document.getElementById(x)))
          .filter(Boolean)
          .join(' ');
        if (t) return t;
      }
      const own = el.closest('label');
      if (own && textOf(own)) return textOf(own);
      let node: Element | null = el.parentElement;
      for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
        const l = node.querySelector('label, legend, [class*="question-title" i], [class*="label" i]');
        if (l && !l.contains(el) && textOf(l)) return textOf(l);
      }
      return clean(el.getAttribute('aria-label') || (el as HTMLInputElement).placeholder || (el as HTMLInputElement).name);
    };
    const isRequired = (el: Element, label: string) =>
      (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true' || /\*\s*$|\*\s/.test(label) || !!el.closest('[class*="required" i]');

    const out: any[] = [];
    const doneGroups = new Set<Element | string>();
    for (const el of Array.from(root.querySelectorAll('input, textarea, select'))) {
      const input = el as HTMLInputElement;
      const t = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (input.type || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'search', 'image', 'reset'].includes(t)) continue;
      if (t === 'file') {
        const fid = el.getAttribute('id') || '';
        const named = /resume|cv/i.test(fid + ' ' + input.name) ? 'Resume/CV' : /cover/i.test(fid + ' ' + input.name) ? 'Cover Letter' : '';
        const byId = fid ? textOf(document.getElementById(`${fid}-label`) || document.getElementById(`${fid}_label`) || root.querySelector(`[id^="${CSS.escape(fid)}"][id$="label"]`)) : '';
        let heading = '';
        for (let node: Element | null = el.parentElement, d = 0; node && d < 6 && !heading; node = node.parentElement, d++) {
          const l = Array.from(node.querySelectorAll('label, legend, [class*="label" i], h3, h4')).map(textOf).find((x) => x && !/^(attach|upload|browse|choose file|dropbox|google drive|enter manually)$/i.test(x));
          if (l) heading = l;
        }
        const label = named || byId || heading || labelOf(el);
        out.push({ id: tag(el), type: 'file', label, required: isRequired(el, label) || /\*/.test(label) });
        continue;
      }
      if (!vis(el)) continue;
      // Helper inputs of custom dropdowns (react-select's hidden required input): not questions of their own.
      if (el.getAttribute('aria-hidden') === 'true' || ((el as HTMLElement).tabIndex === -1 && getComputedStyle(el).opacity === '0')) continue;
      if (t === 'radio' || t === 'checkbox') {
        const group = el.closest('fieldset, [role="radiogroup"], [role="group"]') || (input.name ? input.name : el.parentElement?.parentElement || el);
        if (doneGroups.has(group)) continue;
        doneGroups.add(group);
        const members =
          typeof group === 'string'
            ? Array.from(root.querySelectorAll(`input[name="${CSS.escape(group)}"]`))
            : Array.from((group as Element).querySelectorAll(`input[type="${t}"]`));
        const optLabel = (i: Element) => {
          const iid = i.getAttribute('id');
          const l = (iid && root.querySelector(`label[for="${CSS.escape(iid)}"]`)) || i.closest('label');
          return textOf(l) || clean((i as HTMLInputElement).value);
        };
        const container = typeof group === 'string' ? members[0]?.closest('fieldset, [class*="field" i], [class*="question" i]') : (group as Element);
        const legend = container ? textOf(container.querySelector('legend, [class*="question-title" i], label:not(:has(input))')) : '';
        if (t === 'checkbox' && members.length === 1) {
          const label = optLabel(el) || legend || labelOf(el);
          out.push({ id: tag(el), type: 'checkbox', label: legend && legend !== label ? `${legend} — ${label}` : label, required: isRequired(el, legend || label), filled: input.checked });
          continue;
        }
        const gid = tag((container as Element) || el);
        members.forEach((m) => m.setAttribute('data-aa-group', gid));
        out.push({
          id: gid,
          type: t === 'radio' ? 'radio' : 'checkbox-group',
          label: legend || labelOf(el),
          required: members.some((m) => (m as HTMLInputElement).required) || /\*/.test(legend),
          options: members.map(optLabel),
          filled: members.some((m) => (m as HTMLInputElement).checked),
        });
        continue;
      }
      const label = labelOf(el);
      const combo = el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list' || !!el.closest('[class*="select__control" i], [class*="combobox" i]');
      out.push({
        id: tag(el),
        type: combo ? 'typeahead' : t === 'select' ? 'select' : t === 'textarea' ? 'textarea' : ['email', 'tel', 'url', 'number', 'date'].includes(t) ? t : 'text',
        label,
        required: isRequired(el, label),
        options: t === 'select' ? Array.from((el as HTMLSelectElement).options).map((o) => clean(o.text)).filter((o) => o && !/^(select|choose|please select|--)/i.test(o)) : undefined,
        placeholder: input.placeholder || undefined,
        maxLength: input.maxLength > 0 ? input.maxLength : undefined,
        filled: t === 'select' ? (el as HTMLSelectElement).selectedIndex > 0 : !!input.value,
      });
    }
    // Yes/No answered with two buttons (Ashby boolean questions).
    for (const box of Array.from(root.querySelectorAll('div, fieldset'))) {
      const btns = Array.from(box.children).filter((c) => c.tagName === 'BUTTON' && vis(c));
      if (btns.length !== 2 || !/^yes$/i.test(textOf(btns[0])) || !/^no$/i.test(textOf(btns[1]))) continue;
      const holder = box.parentElement;
      const label = holder ? textOf(holder.querySelector('label, legend, [class*="question-title" i]')) : '';
      const gid = tag(box);
      out.push({ id: gid, type: 'yesno', label, required: /\*/.test(label), options: ['Yes', 'No'] });
    }
    return out.map((f) => ({ ...f, label: f.label.replace(/\s*\*\s*$/, '').slice(0, 400) }));
  }, scope);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The option that best matches the wanted answer (exact, then prefix/contains either way). */
export function matchOption(options: string[], want: string): number {
  const w = norm(want);
  if (!w) return -1;
  const num = want.match(/^\s*(\d+(?:\.\d+)?)\s*%?\s*$/);
  if (num) {
    const v = parseFloat(num[1]);
    const r = options.findIndex((o) => {
      const m = o.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
      return !!m && v >= parseFloat(m[1]) && v <= parseFloat(m[2]) + 0.999;
    });
    if (r >= 0) return r;
  }
  const o = options.map(norm);
  let i = o.findIndex((x) => x === w);
  if (i < 0) i = o.findIndex((x) => x.startsWith(w) || w.startsWith(x));
  if (i < 0) i = o.findIndex((x) => x.includes(w) || (x.length > 3 && w.includes(x)));
  return i;
}

/** Put `answer` into the field. Returns a note when it could not. */
export async function fillField(page: Page, f: FormField, answer: string, files: { resume?: string } = {}): Promise<string | null> {
  const el: Locator = page.locator(`[data-aa="${f.id}"]`).first();
  switch (f.type) {
    case 'file': {
      if (!files.resume) return 'no resume file';
      await el.setInputFiles(files.resume);
      await sleep(1500);
      return null;
    }
    case 'select': {
      const i = matchOption(f.options || [], answer);
      if (i < 0) return `no option matches "${answer}"`;
      await el.selectOption({ label: f.options![i] }).catch(async () => el.selectOption({ index: i + 1 }));
      return null;
    }
    case 'radio':
    case 'checkbox-group': {
      const wants = f.type === 'checkbox-group' ? answer.split(/\s*[;|]\s*/) : [answer];
      const members = page.locator(`[data-aa-group="${f.id}"]`);
      let hit = 0;
      for (const w of wants) {
        const i = matchOption(f.options || [], w);
        if (i < 0) continue;
        const m = members.nth(i);
        await m.check({ force: true }).catch(async () => m.click({ force: true }));
        hit++;
      }
      return hit ? null : `no option matches "${answer}"`;
    }
    case 'checkbox': {
      const on = /^(yes|true|y|1|checked|agree|i agree)$/i.test(answer.trim());
      if (on) await el.check({ force: true }).catch(async () => el.click({ force: true }));
      return null;
    }
    case 'yesno': {
      const yes = /^y/i.test(answer.trim());
      await el.locator('button').nth(yes ? 0 : 1).click();
      return null;
    }
    case 'typeahead': {
      await el.click();
      await el.fill('');
      await el.pressSequentially(answer.slice(0, 40), { delay: 40 });
      await sleep(1800);
      const options = page.locator('[role="option"]:visible, [class*="select__option" i]:visible, li[class*="option" i]:visible');
      const texts = (await options.allInnerTexts().catch(() => [] as string[])).map((t) => t.trim());
      if (texts.length) {
        const i = Math.max(0, matchOption(texts, answer));
        await options.nth(i).click();
      } else {
        await el.press('Enter');
      }
      await sleep(400);
      return texts.length ? null : 'no suggestions appeared (pressed Enter)';
    }
    default: {
      const v = f.maxLength && answer.length > f.maxLength ? answer.slice(0, f.maxLength) : answer;
      await el.fill(v);
      return null;
    }
  }
}

/** Validation messages shown on the page after a submit attempt. */
export async function readErrors(page: Page): Promise<string[]> {
  return page
    .evaluate(() => {
      const vis = (el: Element) => el.getClientRects().length > 0;
      const els = Array.from(document.querySelectorAll('[role="alert"], [class*="error" i], [aria-invalid="true"]')).filter(vis);
      const texts = els.map((e) => ((e as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim()).filter((t) => t && t.length < 300);
      return Array.from(new Set(texts)).slice(0, 10);
    })
    .catch(() => []);
}

/** A visible CAPTCHA challenge (the invisible kind passes on its own in a real browser). */
export async function captchaShown(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    if (/recaptcha\/(api2|enterprise)\/bframe|hcaptcha\.com\/.*challenge|challenges\.cloudflare\.com/.test(f.url())) {
      const el = await f.frameElement().catch(() => null);
      if (el && (await el.isVisible().catch(() => false))) return true;
    }
  }
  return false;
}

/** Custom dropdowns (react-select and the like) only show their options when opened: open each, read, close. */
export async function discoverOptions(page: Page, fields: FormField[]): Promise<void> {
  for (const f of fields) {
    if (f.type !== 'typeahead' || f.options?.length) continue;
    const el = page.locator(`[data-aa="${f.id}"]`).first();
    try {
      await el.click({ timeout: 3000 });
      await sleep(700);
      const texts = (await page.locator('[role="option"]:visible, [class*="select__option" i]:visible').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      // A short fixed list (Yes/No, levels, ranges) is a select in disguise; long lists (countries) are searched by typing.
      if (texts.length && texts.length <= 60) f.options = texts;
      await page.keyboard.press('Escape');
      await sleep(200);
    } catch {
      /* not openable: typed later */
    }
  }
}
