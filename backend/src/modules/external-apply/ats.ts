import { Page } from 'playwright';

export type AtsKind = 'ashby' | 'greenhouse' | 'lever' | 'wellfound' | 'workable' | 'linkedin' | 'aggregator' | 'generic';

/** How one applicant-tracking system is driven: where its form is, how to send it, how success reads. */
export interface Ats {
  kind: AtsKind;
  /** Name for "How did you hear about us?" (owner choice 2026-10-31: the actual board). */
  board: string;
  /** Needs a logged-in account in the AutoApply Chrome. */
  needsLogin?: boolean;
  /** CSS scope of the form once open. */
  scope: string;
  submit: RegExp;
  success: RegExp;
  /** From the posting page to the open form (navigate or click "Apply"). */
  openForm(page: Page): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GENERIC_SUCCESS = /thank(s| you) for (applying|your (application|interest))|application (has been |was )?(submitted|received|sent)|we('ve| have) received your application|successfully (applied|submitted)|you('ve| have) applied/i;

async function clickApply(page: Page) {
  const btn = page.locator('a:visible, button:visible').filter({ hasText: /^\s*(apply( now| for this (job|role|position))?|i'?m interested|easy apply)\s*$/i }).first();
  if (await btn.count()) {
    await btn.click().catch(() => undefined);
    await sleep(3000);
  }
}

export function atsFor(url: string): Ats {
  if (/ashbyhq\.com/i.test(url)) {
    return {
      kind: 'ashby',
      board: 'Ashby job board',
      scope: 'body',
      submit: /^\s*submit( application)?\s*$/i,
      success: /application (was )?(successfully )?submitted|thank(s| you) for (applying|your application)|we('ve| have) received/i,
      async openForm(page) {
        if (!/\/application(\b|$|\?)/.test(page.url())) {
          await page.goto(page.url().replace(/\/?(\?.*)?$/, '/application'), { waitUntil: 'domcontentloaded' });
          await sleep(3500);
        }
      },
    };
  }
  if (/greenhouse\.io/i.test(url)) {
    return {
      kind: 'greenhouse',
      board: 'Greenhouse job board',
      scope: 'body',
      submit: /^\s*submit( application)?\s*$/i,
      success: /thank you for applying|application (has been )?(submitted|received)|we('ve| have) received/i,
      async openForm(page) {
        const form = page.locator('#application-form, form#application_form, form[action*="applications"]').first();
        if (!(await form.count())) await clickApply(page);
        await form.scrollIntoViewIfNeeded().catch(() => undefined);
      },
    };
  }
  if (/lever\.co/i.test(url)) {
    return {
      kind: 'lever',
      board: 'Lever job board',
      scope: 'body',
      submit: /^\s*submit application\s*$/i,
      success: /application submitted|thank(s| you) for applying/i,
      async openForm(page) {
        if (!/\/apply(\b|$|\?)/.test(page.url())) {
          await page.goto(page.url().replace(/\/?(\?.*)?$/, '/apply'), { waitUntil: 'domcontentloaded' });
          await sleep(3000);
        }
      },
    };
  }
  if (/wellfound\.com|angel\.co/i.test(url)) {
    return {
      kind: 'wellfound',
      board: 'Wellfound',
      needsLogin: true,
      scope: '[role="dialog"], [class*="modal" i], body',
      submit: /^\s*(send application|submit application|apply|send)\s*$/i,
      success: /application sent|applied|you('ve| have) applied|application submitted/i,
      openForm: clickApply,
    };
  }
  if (/workable\.com/i.test(url)) {
    return {
      kind: 'workable',
      board: 'Workable job board',
      scope: 'body',
      submit: /^\s*submit( application)?\s*$/i,
      success: GENERIC_SUCCESS,
      async openForm(page) {
        if (!/\/apply\/?(\?|$)/.test(page.url())) await clickApply(page);
      },
    };
  }
  if (/linkedin\.com/i.test(url)) {
    return { kind: 'linkedin', board: 'LinkedIn', scope: 'body', submit: /^$/, success: /^$/, openForm: async () => undefined };
  }
  if (/himalayas\.app|weworkremotely\.com|remoteok\.com|remotive\.com|wellfound\.com\/jobs$/i.test(url)) {
    return { kind: 'aggregator', board: /himalayas/i.test(url) ? 'Himalayas' : /weworkremotely/i.test(url) ? 'We Work Remotely' : 'An online job board', scope: 'body', submit: /^$/, success: /^$/, openForm: async () => undefined };
  }
  return {
    kind: 'generic',
    board: 'The company careers page',
    scope: 'body',
    submit: /^\s*(submit( application)?|apply|send( application)?)\s*$/i,
    success: GENERIC_SUCCESS,
    openForm: clickApply,
  };
}

const UPSELL = /career-services|copilot|pricing|signup|sign-up|login|jobsmartscale|doubleclick|googleadservices|utm_medium=ad/i;

/**
 * On an aggregator page: where its apply goes. A plain link is read; an "Apply now" button (Himalayas) is clicked
 * and the new tab or navigation is followed. Ads and the aggregator's own upsells are skipped.
 */
export async function employerLink(page: Page): Promise<string | null> {
  const host = new URL(page.url()).hostname.replace(/^www\./, '');
  const links = await page.$$eval('a[href]', (as) => as.map((a) => ({ href: (a as HTMLAnchorElement).href, text: ((a as HTMLElement).innerText || '').trim() })));
  const apply = links.filter((l) => /^\s*apply/i.test(l.text) && /^https?:/.test(l.href) && !UPSELL.test(l.href));
  const external = apply.find((l) => !l.href.includes(host));
  if (external) return external.href;
  // Members-only apply (Himalayas): the link goes to sign-up; the caller reports it as a login wall.
  const wall = links.find((l) => /^\s*apply/i.test(l.text) && /\/(signup|sign-up|register|login|signin)\b/i.test(l.href));
  if (wall) return wall.href;
  const button = page.locator('button:visible, [role="button"]:visible, a:visible').filter({ hasText: /^\s*apply( now| for this (job|role))?\s*$/i }).first();
  if (await button.count()) {
    const before = page.url();
    const popup = page.context().waitForEvent('page', { timeout: 10000 }).catch(() => null);
    await button.click().catch(() => undefined);
    const tab = await popup;
    if (tab) {
      await tab.waitForLoadState('domcontentloaded').catch(() => undefined);
      await sleep(1500);
      const url = tab.url();
      await tab.close().catch(() => undefined);
      if (/^https?:/.test(url) && !UPSELL.test(url)) return url;
    }
    await sleep(3000);
    if (page.url() !== before && (/\/(signup|sign-up|register|login|signin)\b/i.test(page.url()) || !UPSELL.test(page.url()))) return page.url();
  }
  return apply[0]?.href || null;
}

/** On a company's job board (no posting chosen): the posting whose title matches. */
export async function postingOnBoard(page: Page, title: string): Promise<string | null> {
  const want = title.toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim();
  const words = want.split(' ').filter((w) => w.length > 2);
  const links = await page.$$eval('a[href]', (as) => as.map((a) => ({ href: (a as HTMLAnchorElement).href, text: ((a as HTMLElement).innerText || '').split('\n')[0].trim().toLowerCase() })));
  let best: { href: string; score: number } | null = null;
  for (const l of links) {
    const t = l.text.replace(/[^a-z0-9+#]+/g, ' ').trim();
    if (!t) continue;
    const score = t === want ? 100 : words.filter((w) => t.includes(w)).length / Math.max(words.length, 1);
    if (score >= 0.75 && (!best || score > best.score)) best = { href: l.href, score };
  }
  return best?.href || null;
}
