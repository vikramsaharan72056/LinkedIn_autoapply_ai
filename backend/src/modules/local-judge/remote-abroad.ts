/**
 * Owner rule 2026-12-07: outside India only work-from-home roles. In India any city, on-site or hybrid is fine.
 * Owner rule 2026-12-28: an on-site or hybrid job abroad is fine too when the posting itself says the employer
 * sponsors the work visa (offersVisaSponsorship). Relocation help alone does not count.
 * A place counts as abroad only when it is recognised as foreign: LinkedIn often shows an Indian city without the
 * country ("Kanayannur (On-site)"), so an unknown place is treated as India.
 */

const INDIA = /\b(india|bharat|bengaluru|bangalore|hyderabad|gurugram|gurgaon|noida|delhi|mumbai|pune|chennai|kolkata|ahmedabad|jaipur|kochi|mohali|chandigarh|indore|surat|coimbatore|trivandrum|thiruvananthapuram|haryana|gujarat|karnataka|maharashtra|telangana|tamil nadu|kerala)\b/i;

const COUNTRIES =
  'germany|deutschland|austria|switzerland|france|italy|spain|portugal|netherlands|belgium|luxembourg|poland|czechia|czech republic|slovakia|hungary|romania|bulgaria|greece|sweden|norway|denmark|finland|iceland|ireland|united kingdom|england|scotland|wales|estonia|latvia|lithuania|ukraine|serbia|croatia|slovenia|turkey|türkiye|cyprus|malta|united states|usa|canada|mexico|brazil|argentina|chile|colombia|costa rica|peru|australia|new zealand|singapore|malaysia|indonesia|philippines|thailand|vietnam|hong kong|china|taiwan|japan|south korea|united arab emirates|uae|saudi arabia|qatar|kuwait|bahrain|oman|israel|egypt|nigeria|kenya|south africa|morocco|pakistan|bangladesh|sri lanka|nepal|europe|european union';
const CITIES =
  'berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|vienna|zurich|zürich|geneva|london|manchester|dublin|amsterdam|paris|madrid|barcelona|lisbon|milan|warsaw|prague|stockholm|copenhagen|oslo|helsinki|new york|san francisco|los angeles|seattle|austin|boston|chicago|toronto|vancouver|dubai|abu dhabi|riyadh|doha|kuala lumpur|jakarta|manila|bangkok|tokyo|seoul|sydney|melbourne|tel aviv';
const ABROAD = new RegExp(`(^|[^\\p{L}])(${COUNTRIES}|${CITIES})(?=$|[^\\p{L}])`, 'iu');
/** "Houston, TX", "Toronto, ON": state and province codes after a comma, upper case only. */
const STATE_CODE =
  /,\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|ON|BC|QC|AB)\b/;

export function isAbroad(place: string): boolean {
  const p = place || '';
  if (INDIA.test(p)) return false;
  return ABROAD.test(p) || STATE_CODE.test(p);
}

const REMOTE_TEXT = /\b(100\s?% remote|fully[- ]remote|full[- ]remote|remote[- ]first|remote[- ]only|work from anywhere|(this is|it is) an? (fully )?remote (role|position|job)|(location|work ?place|work mode)\s*:\s*remote|work from home)\b/i;
const NOT_REMOTE = /\((on-?site|hybrid)\)|\b(on-?site only|not (a )?remote|no remote)\b/i;

const SPONSOR_YES = new RegExp(
  [
    String.raw`\bvisa sponsorship\b[^.\n]{0,40}\b(is |will be |can be )?(available|provided|offered|included|supported|possible)\b`,
    String.raw`\b(we|company|employer|they)\b[^.\n]{0,30}\b(will |can |do |are able to |happy to |offer to )?(sponsor|support)\b[^.\n]{0,20}\b(visa|work permit|work visa|blue card|h-?1b|skilled worker|relocation visa)`,
    String.raw`\b(provide|provides|offer|offers|offering|including|includes|with)\b[^.\n]{0,25}\b(visa sponsorship|sponsorship of (your |the )?(work )?(visa|permit)|work permit sponsorship|work visa support|visa support|blue card support)\b`,
    String.raw`\b(sponsorship|visa support|work permit support)\b\s*[:\-–]\s*(yes|available|provided)\b`,
    String.raw`\bvisa (and|&) relocation (support|assistance|package)\b`,
    String.raw`\brelocation (and|&) visa (support|assistance|sponsorship)\b`,
  ].join('|'),
  'i',
);
// 2026-12-29 Jobgether: "Visa sponsorship and relocation assistance are not available" read as an offer; the
// negation after the noun and "must be legally authorized to work in X" now count as no.
const SPONSOR_NO_AFTER = /\b(sponsor|sponsorship|visa)\b[^.\n]{0,60}\b(not|n't|never)\b[^.\n]{0,15}\b(available|provided|offered|possible|supported|sponsor)|\b(must|should) be (legally )?(authori[sz]ed|eligible|permitted) to work in\b/i;
const SPONSOR_NO =
  /\b(no|not|unable to|cannot|can't|can ?not|do not|don't|does not|doesn't|won't|will not|without)\b[^.\n]{0,40}\b(sponsor|sponsorship|visa)\b|\bsponsorship (is )?not (available|provided|offered|possible)\b|\b(must|should) (already )?(have|hold|possess)\b[^.\n]{0,40}\b(right to work|work (permit|authori[sz]ation)|valid visa)\b|\b(eu|us|uk) (citizens?|residents?) only\b/i;

/** True only when the posting says the employer sponsors the visa and nothing in it says the opposite. */
export function offersVisaSponsorship(text?: string): boolean {
  const t = text || '';
  return SPONSOR_YES.test(t) && !SPONSOR_NO.test(t) && !SPONSOR_NO_AFTER.test(t);
}

/** Work-from-home by the title, location, LinkedIn flag or description, and not marked on-site / hybrid. */
export function isRemoteJob(job: { location?: string; title?: string; jdText?: string; isRemote?: boolean }): boolean {
  const head = `${job.title || ''} ${job.location || ''}`;
  return !NOT_REMOTE.test(head) && (!!job.isRemote || /\bremote\b/i.test(head) || REMOTE_TEXT.test(job.jdText || ''));
}

/**
 * Owner rule 2026-12-28: an on-site / hybrid job abroad that sponsors the visa. For such a job the honest answers are
 * "yes, I need sponsorship" and "no, not yet authorised to work there" (the master's "no sponsorship required" holds
 * for India and remote work only).
 */
export function needsVisaForJob(job?: { location?: string; title?: string; jdText?: string; isRemote?: boolean } | null): boolean {
  if (!job) return false;
  return isAbroad(job.location || '') && !isRemoteJob(job) && offersVisaSponsorship(job.jdText);
}

/** Dropped-because text when the job sits outside India and is not work-from-home; null when the rule is met. */
/**
 * 2026-12-29 RockstarDevelopers: "Du arbeitest remote aus Deutschland" is remote only for people living in that
 * country, which an owner in India cannot take. English and German wording.
 */
const REMOTE_LOCKED_TO_COUNTRY = /\b(remote (aus|in|innerhalb) (deutschland|der eu|europa|österreich|der schweiz)|wohnsitz in (deutschland|der eu|österreich|der schweiz)|in deutschland (ansässig|wohnhaft|lebst)|arbeitserlaubnis (für|in) (deutschland|die eu|der eu)|remote (within|from|in) (the )?(us|usa|united states|uk|united kingdom|eu|europe|germany|canada|australia)( only)?\b(?! or india)|must (be based|reside|live|be located) in (the )?(us|usa|united states|uk|united kingdom|eu|europe|germany|canada|australia)|(us|uk|eu)[- ]based (candidates|applicants) only|only (open to|accepting) (candidates|applicants) (based |located )?in (the )?(us|usa|united states|uk|eu|europe|germany|canada))/i;
/** The work itself is in German (owner does not work in German). */
const GERMAN_REQUIRED = /\b(projektsprache[^.\n]{0,40}deutsch|(fließend|fliessend|verhandlungssicher\w*|sehr gute\w*)\s+deutsch|deutsch\s*\(?(c1|c2)|deutschkenntnisse|fluent (in )?german|german (c1|c2|fluency|is required)|business[- ]fluent german)\b/i;

/** Wording that a remote role abroad can be done from India. */
const OPEN_TO_INDIA = /\b(anywhere(?! (with)?in (the )?(eu|european union|europe|us|usa|united states|uk|germany|spain|france|poland|country|canada|emea|latam|americas))|worldwide|world-wide|global(ly)? remote|remote[- ]global|fully distributed|any (country|location|time ?zone)|from any country|india|apac|asia|asia[- ]pacific|rest[- ]of[- ](the[- ])?world|international (candidates|applicants)|all time ?zones|ist time ?zone|gmt\+5:?30|utc\+5:?30)\b/i;

const LANG_WORDS: Record<string, RegExp> = {
  Spanish: /\b(para|con|nuestro|nuestra|equipo|buscamos|experiencia|trabajo|empresa|desarrollo|conocimientos|ofrecemos)\b/gi,
  French: /\b(pour|avec|notre|nous|équipe|expérience|vous|poste|entreprise|développement|compétences|télétravail)\b/gi,
  German: /\b(und|mit|für|wir|unser|unsere|erfahrung|kenntnisse|aufgaben|bieten|deine|du)\b/gi,
  Polish: /\b(oraz|dla|jest|doświadczenie|zespół|znajomość|praca|wymagania|oferujemy|projektów)\b/gi,
  Dutch: /\b(en|met|voor|wij|ons|onze|ervaring|kennis|werk|bieden|jouw)\b/gi,
  Italian: /\b(per|con|nostro|nostra|esperienza|lavoro|azienda|sviluppo|conoscenza|offriamo)\b/gi,
  Portuguese: /\b(para|com|nosso|nossa|equipe|experiência|trabalho|empresa|desenvolvimento|oferecemos)\b/gi,
};
const ENGLISH_WORDS = /\b(the|and|with|for|you|your|our|we|experience|team|will|of|to)\b/gi;

/** The language a posting is written in when it is not English (null for English or too little text). */
export function foreignLanguage(jd: string): string | null {
  const text = jd.slice(0, 4000);
  const en = (text.match(ENGLISH_WORDS) || []).length;
  let best: string | null = null;
  let bestN = 0;
  for (const [name, re] of Object.entries(LANG_WORDS)) {
    const n = (text.match(re) || []).length;
    if (n > bestN) { best = name; bestN = n; }
  }
  return best && bestN >= 8 && bestN > en ? best : null;
}

export function abroadProblem(job: { location?: string; title?: string; jdText?: string; isRemote?: boolean }): string | null {
  const loc = job.location || '';
  if (!isAbroad(loc)) return null;
  const jd = job.jdText || '';
  if (REMOTE_LOCKED_TO_COUNTRY.test(jd) && !offersVisaSponsorship(jd)) return `outside India (${loc}): remote only for people living in that country`;
  if (GERMAN_REQUIRED.test(jd)) return `outside India (${loc}): the work needs German`;
  // 2026-12-29 (Apiux "100% remoto desde España", Anakine "télétravail depuis toute la France", Jobgether "based in
  // Germany"): LinkedIn's "<Country> (Remote)" nearly always means remote inside that country. A remote job abroad now
  // counts only when the posting shows it is open to someone in India, and a posting written in another language is
  // work in that language.
  const lang = foreignLanguage(jd);
  if (lang && !offersVisaSponsorship(jd)) return `outside India (${loc}): the posting is in ${lang}`;
  if (isRemoteJob(job) && !offersVisaSponsorship(jd) && !OPEN_TO_INDIA.test(`${loc}\n${jd}`)) return `outside India (${loc}): remote, but nothing shows it is open to someone in India`;
  if (isRemoteJob(job) || offersVisaSponsorship(job.jdText)) return null;
  return `outside India (${loc}), not work-from-home and no visa sponsorship stated`;
}
