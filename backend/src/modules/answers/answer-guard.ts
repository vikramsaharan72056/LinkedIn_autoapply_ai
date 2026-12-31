/**
 * Answer guardrails (owner request 2026-11-10, after the Awesome Motive / Workable application went out with
 * "on" and an email address as essay answers, "Chennai" as location, "3 months or more" as notice and 12 USD as pay).
 *
 * Confidence numbers alone did not stop any of that: every bad answer came from a fuzzy answer-bank match or the
 * local model at 0.8-0.9. These checks look at what the answer IS against what the question ASKS, and run on every
 * candidate answer (profile, bank, assessment, model) before it can be typed, and on everything written to the bank.
 */

/** Note on a deliberately blank answer: callers leave the field empty and must not ask the owner about it. */
export const SKIP_OPTIONAL = 'skip: optional field the owner leaves blank';

/**
 * "Current CTC / current salary / CCTC" questions. Owner rule 2026-11-25: give the current CTC only when the form
 * makes the field required, so it never anchors an offer when it can be left out. Expected-CTC questions do not match.
 */
export function isCurrentCtcQuestion(label: string): boolean {
  const l = (label || '').toLowerCase();
  if (/\b(expected|expectation|desired|target)\b|\bectc\b/.test(l)) return false;
  if (/\bcctc\b/.test(l) || /^\s*ctc\s*[?:.]?\s*$/.test(l)) return true; // a bare "CTC" box sits beside "ECTC"
  return /\b(current|present|existing|last|drawing)\b[^?]{0,30}\b(ctc|salary|compensation|package|pay|remuneration|fixed|annual income)\b/.test(l);
}

export interface GuardField {
  label: string;
  type?: string;
  options?: string[];
}

/** Values that are form internals, never answers ("on" is an unchecked checkbox's value attribute). */
const JUNK = /^(on|off|true|false|null|undefined|nan|n\/a|na|none|-|\.|select|select an option|choose|please select)$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const URL = /^(https?:\/\/|www\.)\S+$/i;
const PHONE = /^\+?[\d\s()-]{7,}$/;

/** Questions that want a sentence or more, not a token. */
export function isLongForm(f: GuardField): boolean {
  const l = (f.label || '').trim();
  if ((f.options || []).length) return false;
  // Yes/no questions ("Have you completed a Bachelor's...", "Follow X to stay up to date") and numbers / ratings
  // ("How many years...", "How do you rate...") take a short answer however long they are.
  if (/^(do|does|did|have|has|are|is|was|were|can|could|will|would|should|follow)\b/i.test(l)) return false;
  if (/\b(how many|how much|years?|months?|number of|in days|rate your|how do you rate|on a scale|out of (5|10)|percentage|[ec]?ctc|salary|lpa|lakhs?|lacs?)\b/i.test(l)) return false;
  // "What is your overall fulltime experience as a ...?" asks for a duration (2026-11-13: "4-5 years" was rejected).
  if (/\b(overall|total|relevant)\s+(full[- ]?time\s+|professional\s+|work\s+)?experience\b/i.test(l) && !/\b(describe|explain|tell us)\b/i.test(l)) return false;
  // 2026-12-29 RockstarDevelopers: German count / amount / date questions ("Wie viele Jahre...", "In wie vielen
  // Projekten...", "Gehaltserwartung in EUR", "frühestmögliches Startdatum") take a number or a date; "5" was rejected
  // as "needs sentences", so the question went to the owner and talk near the phone ended up in the form.
  if (/(^|\s)(wie viele|in wie vielen|wie viel|anzahl|jahre|monate|gehalt\S*|gehaltserwartung|startdatum|eintrittsdatum|kündigungsfrist|wann)(\s|$|[?.,])/i.test(l)) return false;
  if (f.type === 'number' || f.type === 'date') return false;
  // 2026-12-28: VRINDA put "CURRENT LOCATION" in a textarea and "Gurugram" was rejected as too short; a short label
  // naming a short-answer field stays short even in a textarea.
  if (/\b(link|url|website|portfolio|github|email|phone|city|location|address|linkedin|facebook|twitter|qualification|degree)\b/i.test(l) && l.length < 40) return false;
  // 2026-12-31 PDI Technologies: "What is your notice period?" in a textarea; "Immediately available" was rejected as
  // too short and the owner was asked on his phone. Notice, pay and location answers are short in any field type.
  if (isNoticeQuestion(l) || isPayQuestion(l) || isLocationQuestion(l)) return false;
  if (f.type === 'textarea') return true;
  if (/\b(link|url|website|portfolio|github|profile url|email|phone|number|years?|days|ctc|salary|pay|notice|city|location)\b/i.test(l) && l.length < 90) return false;
  return (
    l.length >= 70 ||
    /^(tell us|describe|explain|walk (us|me) through|share (an|a|one) (example|story|project)|what (did|would|is the most|was the)|how (did|would|do) you|why (do|would|are) you|give (an|a|us) example)/i.test(l)
  );
}

/** "Email", "Email address", "Your email"; not a question that merely mentions "email engagement". */
export const asksEmail = (l: string) => /\byour e-?mail\b|\be-?mail (address|id)\b/i.test(l) || (/\be-?mail\b/i.test(l) && l.trim().length < 40);
export const asksUrl = (l: string) => /\b(link|links|url|website|portfolio|github|gitlab|linkedin|profile|demo|where can we see|share (your )?work)\b/i.test(l);
export const asksPhone = (l: string) => /\b(phone|mobile|contact number|whatsapp)\b/i.test(l);
// 2026-12-29: German pay questions too ("Was ist Deine jährliche Gehaltserwartung in EUR?" got "20").
// export const isPayQuestion = (l: string) => /\b([ec]?ctc|salary|compensation|pay|package|remuneration|expected (annual )?(income|earnings)|expected gross( fixed)?|gross fixed|rate)\b/i.test(l);
export const isPayQuestion = (l: string) => /\b([ec]?ctc|salary|compensation|pay|package|remuneration|expected (annual )?(income|earnings)|expected gross( fixed)?|gross fixed|rate)\b/i.test(l) || /gehalt|vergütung|verdienst/i.test(l);
export const isNoticeQuestion = (l: string) =>
  /\bnotice\b|how soon\b.*\b(join|start)|earliest (possible )?(start|joining) date|when can you (join|start)|available to (join|start)|joining (date|time)|immediate joiner|start date/i.test(l);
/** Wider than the old LOCATION_Q: "Location (City, Country)", "City", "Current city *". */
export const isLocationQuestion = (l: string) => /^\s*(current\s+)?(location|city)\b|\bcurrent (city|location)\b|where (are you|do you) (based|live|located|reside|stay)/i.test(l);

/** Why an answer cannot be used for this question, or null when it can. */
/** Questions about academic grades: CGPA, GPA, percentage or marks in a degree, 12th or 10th. */
export function isGradeQuestion(label: string): boolean {
  const l = (label || '').toLowerCase();
  if (/\b(c?gpa|cpi|sgpa)\b/.test(l)) return true;
  // 2026-12-31 setlmint.com: the local model had stored "85" for "Please share your CET Percentile". Entrance-exam
  // scores, percentiles and ranks are not in the master either (owner: never took JEE Main or Advanced).
  if (/\b(jee|cet|mht[- ]?cet|gate|neet|cat|gre|gmat|sat|toefl|ielts|cuet|bitsat|entrance (exam|test))\b/.test(l) && /\b(score|percentile|percentage|rank|marks|result|band)\b/.test(l)) return true;
  return /\b(percentage|percent|marks|score|grade)\b/.test(l) && /\b(graduation|graduate|degree|bachelor'?s?|college|university|b\.?tech|b\.?e|12th|10th|hsc|ssc|class (x|xii|10|12)|board|academic)\b/.test(l);
}

export function rejectAnswer(f: GuardField, answer: string, source?: string): string | null {
  const a = String(answer ?? '').trim();
  const l = (f.label || '').trim();
  const options = (f.options || []).filter(Boolean);
  if (!a) return null; // blank is handled by the caller (required fields are held)
  if (JUNK.test(a)) return `"${a}" is a form value, not an answer`;
  // 2026-11-13: the local model typed "85" for "CGPA or percentage in graduation"; the master has no grade, so only
  // the owner can answer these.
  if (source !== 'user' && isGradeQuestion(l)) return 'an academic grade, which is not in the master resume (the owner answers these)';
  if (options.length) return null; // option pickers are checked against the options elsewhere
  if (EMAIL.test(a) && !asksEmail(l)) return 'an email address given to a question that does not ask for one';
  if (URL.test(a) && !asksUrl(l)) return 'a link given to a question that does not ask for one';
  if (PHONE.test(a) && !/\d{4}/.test(l) && !asksPhone(l) && !/\b(years?|days|number|how many|[ec]?ctc|salary|pay|package|compensation|notice|lpa|inr|usd)\b/i.test(l)) return 'a phone number given to a question that does not ask for one';
  if (isLongForm(f)) {
    const words = a.split(/\s+/).filter((w) => /[a-z]/i.test(w)).length;
    if (words < 6 && !(asksUrl(l) && URL.test(a))) return `a ${words}-word answer to a question that needs sentences`;
  }
  if (isPayQuestion(l)) {
    const why = implausiblePay(l, a);
    if (why) return why;
  }
  return null;
}

/** Pay figures that cannot be meant: "12" for USD per year, "8" for INR, "800000" for LPA. */
export function implausiblePay(label: string, answer: string): string | null {
  const l = label.toLowerCase();
  const nums = (answer.replace(/,/g, '').match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!nums.length) return null;
  const n = Math.max(...nums);
  const monthly = /\b(monthly|per month|a month|\/month|pm)\b/.test(l);
  if (/\b(usd|dollars?|eur|euros?|gbp|pounds?|aed|sgd|cad|aud)\b|[$€£]/.test(l)) {
    const min = monthly ? 300 : 3000;
    return n < min ? `${n} is not a believable ${monthly ? 'monthly' : 'annual'} pay in that currency` : null;
  }
  if (/\b(lpa|lakhs?|lacs?|l\.p\.a)\b/.test(l)) return n < 1 || n > 200 ? `${n} is not a believable LPA figure` : null;
  if (/\b(inr|rupees?|rs\.?)\b|₹/.test(l) || /\b([ec]?ctc|salary|package)\b/.test(l)) {
    // Either an LPA-style figure in text ("12 LPA") or a full INR amount.
    if (/lpa|lakh/i.test(answer)) return n < 1 || n > 200 ? `${n} LPA is not believable` : null;
    const min = monthly ? 10000 : 100000;
    return n < min ? `${n} is not a believable ${monthly ? 'monthly' : 'annual'} INR amount` : null;
  }
  return null;
}

/** Bank entries that must not be stored (or must be purged): junk, misplaced contact data, job-specific facts. */
export function rejectForBank(question: string, answer: string, source?: string): string | null {
  const q = (question || '').trim();
  if (!q || JUNK.test(q)) return 'question is a form value';
  const why = rejectAnswer({ label: q }, answer, source);
  if (why) return why;
  // Notice, location and pay come from the profile and the job (owner rules); a remembered answer only goes stale.
  if (isNoticeQuestion(q) || isLocationQuestion(q) || isPayQuestion(q)) return 'answered from the profile, not remembered';
  // Overall years grow every month; the profile works them out from the career start (2026-11-20).
  if (source !== 'user' && isOverallExperienceQuestion(q)) return 'overall experience comes from the profile, not remembered';
  return null;
}

/**
 * Willingness questions the owner always answers yes to (owner rule 2026-11-20): relocate anywhere in India / work
 * on-site in any city, remote work from anywhere, any time zone or shift. Questions about where he lives NOW
 * ("Are you currently living in Pune?") are not willingness questions and return null.
 */
export function availabilityKind(label: string): 'timezone' | 'relocate' | 'remote' | null {
  const l = (label || '').toLowerCase().replace(/\s+/g, ' ');
  if (/\bhow many\b|\bwhich\b.*\btime ?zone\b.*\b(are you|do you live)\b|\bwhat is your (current )?time ?zone\b/.test(l)) return null;
  if (/\b(currently|presently)\b.*\b(living|residing|based|located|staying)\b|\bare you (living|residing|based|located|staying) in\b|\bdo you (live|reside|stay) in\b/.test(l) && !/relocat|willing|open to|comfortable|ready to/.test(l)) return null;
  const willing = /\b(willing|comfortable|ok(ay)?|open|able|ready|flexible|available|availability|fine|happy|agree|can you|could you|would you|will you|do you mind|prepared)\b|\?\s*$/.test(l);
  if (!willing) return null;
  if (/time ?zones?|\b(us|usa|uk|eu|european|american|australian|est|edt|pst|pdt|cst|cdt|gmt|bst|cet|aest|utc)\b[^?]{0,25}\b(hours|shifts?|time|timings?)\b|night shifts?|rotational shifts?|rotating shifts?|\bshifts?\b|overlap|odd hours|late (night|evening)|early morning|flexible (working )?hours|work(ing)? hours of/.test(l)) return 'timezone';
  if (/\bremote(ly)?\b|work from home|\bwfh\b|anywhere in the world|distributed team/.test(l)) return 'remote';
  if (/relocat|move to|shift to|on-?site|in-?office|work(ing)? from (the |our )?([a-z]+ ){0,3}office|\boffice\b[^?]{0,20}\bdays?\b|hybrid|commut|travel to (the|our) office|anywhere in india|pan[- ]india|any location/.test(l)) return 'relocate';
  // 2026-12-14: "comfortable working out of Financial District Hyderabad for 3 days a week", "comfortable working from
  // Bangalore", "face to face interview in Pune" slipped through and a remembered local-model "No" won.
  if (/\b\d\s*(-|to)?\s*\d?\s*days? (a|per|in a) week\b|\bdays? (in|at|from) (the |our )?office\b|face[- ]to[- ]face|\bf2f\b|in[- ]person (interview|round|meeting)|walk[- ]?in/.test(l)) return 'relocate';
  if (/\b(work(ing)?|based|join(ing)?|report(ing)?|attend(ing)?|interview(s|ing)?)\b[^?]{0,45}\b(bangalore|bengaluru|hyderabad|pune|mumbai|navi mumbai|delhi|new delhi|ncr|noida|gurugram|gurgaon|chennai|kolkata|ahmedabad|kochi|jaipur|indore|chandigarh|coimbatore|trivandrum|thiruvananthapuram|mohali|nagpur|vizag|visakhapatnam|bhubaneswar|lucknow|surat|vadodara)\b/.test(l)) return 'relocate';
  return null;
}

/**
 * "Have you shipped / deployed an app to production that real users use?" (owner rule 2026-11-20: yes, the
 * medical bill negotiation platform at Brainerhub and app.veltora.tech). Counting questions ("how many users") are not.
 */
export function isProductionUsersQuestion(label: string): boolean {
  const l = (label || '').toLowerCase();
  if (/\bhow many\b|\bnumber of\b/.test(l)) return false;
  const shipped = /\b(production|prod|live|launched|shipped|deployed|released|went live|go[- ]live|in the hands of)\b/.test(l);
  const users = /\b(real|actual|active|paying|live|end|external)[- ]?(users?|customers?|clients?)\b|\b(users?|customers?)\b[^?]{0,30}\b(using|use|used|rely)\b|\bused by\b[^?]{0,20}\b(users?|customers?|people)\b/.test(l);
  return shipped && users;
}

/** "How many years of total / overall / professional / engineering experience..." (not one named skill). */
export function isOverallExperienceQuestion(label: string): boolean {
  const l = (label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^(total )?experience in (years|yrs)\??$/.test(l)) return true;
  if (!/\b(years?|yrs)\b/.test(l)) return false;
  // "...years of experience do you have?" with nothing after it.
  if (/\b(years?|yrs) of (total |overall |work |professional )?experience (do|have) you (have|got|had)\s*\??$/.test(l)) return true;
  // "total / overall / software development / engineering / full stack (development) experience"
  if (/\b(total|overall|professional|work|working|engineering|industry|software|relevant|it|full[- ]?time|full[- ]?stack)\b( (development|engineering|software|work|professional|industry))* (experience|exp)\b/.test(l)) return true;
  // "experience ... in Engineering / Software Development / IT"
  if (/\bexperience (do you have |you have )?in (software( development| engineering)?|engineering|it|the industry|total)\b/.test(l)) return true;
  return /\btotal (years|yrs)\b/.test(l);
}

/**
 * Owner incident 2026-12-31: "Are you currently employed at Keurig Dr Pepper / JDE Peet's or any of their affiliates?"
 * was answered Yes (also DAZN 2026-11-10, submitted, and Nielsen 2026-12-27) because a generic "currently employed"
 * rule fired. A question about working for the HIRING company (named, "the company", "us", affiliates, an entity)
 * is No unless that company is one of the owner's own employers (callers check the master work history).
 */
export function isHiringCompanyEmploymentQuestion(label: string, company?: string): boolean {
  const l = (label || '').toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/\s+/g, ' ');
  if (!/\b(employed|employee|employment|working (for|at|with)|work(ed)? (for|at|with)|been (with|at)|contractor|temporary associate)\b/.test(l)) return false;
  // A yes/no about the candidate's own status, not "why do you want to work with us" or "does that work for you".
  if (!/\b(are|were|have|has|did) you\b|\bever\b|\bcurrently\b|\bpreviously\b/.test(l)) return false;
  if (/\b(why|what|how|describe|tell us|explain|want to|would like to|excited|interested|willing)\b/.test(l)) return false;
  // Relatives, friends and referrals are a different question.
  if (/\b(relative|family|friend|spouse|related to|know anyone|anyone you know|referr)/.test(l)) return false;
  const marker = /\b(this company|the company|our company|this organi[sz]ation|for us|with us|at us|by us|affiliates?|subsidiar(y|ies)|entity|entities|group companies)\b/.test(l);
  const co = (company || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !/^(inc|ltd|llc|pvt|private|limited|the|and|group|india|technologies|technology|solutions|services|company|corp|corporation)$/.test(w));
  const named = co.length > 0 && co.some((w) => new RegExp(`\\b${w}\\b`).test(l.replace(/[^a-z0-9 ]/g, ' ')));
  return marker || named;
}
