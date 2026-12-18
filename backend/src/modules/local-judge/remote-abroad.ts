/**
 * Owner rule 2026-12-07: outside India only work-from-home roles. In India any city, on-site or hybrid is fine.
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

/** Dropped-because text when the job sits outside India and is not work-from-home; null when the rule is met. */
export function abroadProblem(job: { location?: string; title?: string; jdText?: string; isRemote?: boolean }): string | null {
  const loc = job.location || '';
  if (!isAbroad(loc)) return null;
  const head = `${job.title || ''} ${loc}`;
  const remote = !NOT_REMOTE.test(head) && (!!job.isRemote || /\bremote\b/i.test(head) || REMOTE_TEXT.test(job.jdText || ''));
  return remote ? null : `outside India (${loc}) and not work-from-home`;
}
