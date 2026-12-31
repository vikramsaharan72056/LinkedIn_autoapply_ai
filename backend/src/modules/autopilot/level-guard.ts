/**
 * Level guard (owner 2026-12-31: "I am somebody with 4 years of experience. Why the system applied for an intern
 * role?"). CoinsLive "Full Stack AI Engineer Intern" scored 72 on skills alone and was applied to on 2026-12-30.
 *
 * Internships, trainee / apprentice / fresher / graduate programmes and entry-level roles are never applied to,
 * unless the owner shared the job himself. Checked by the LinkedIn local judge and again just before autopilot applies,
 * so jobs judged "apply" before this rule are stopped too.
 */

const TITLE_TOO_JUNIOR =
  /\b(intern|interns|internship|trainee|apprentice(ship)?|fresher|freshers|graduate (developer|engineer|programme|program|trainee|role)|new grad|campus (hire|hiring)|entry[- ]level|working student|werkstudent|praktikum|praktikant(in)?|stagiaire|stage)\b/i;

const JD_TOO_JUNIOR =
  /\b(this is an? (paid |unpaid )?internship|internship (role|program|programme|opportunity|position)|(monthly )?stipend|unpaid|training program(me)? for freshers|freshers (are )?(welcome|can apply|only)|0\s*(-|–|to)\s*1 (years?|yrs?)|no (prior )?experience (is )?required)\b/i;

/** Why the job is below the owner's level, or null. `ownerShared` jobs are never judged (owner rule 2026-12-28). */
export function levelProblem(job: { title?: string | null; jdText?: string | null; ownerShared?: boolean | null }): string | null {
  if (job.ownerShared) return null;
  const title = (job.title || '').replace(/\s+/g, ' ');
  const t = TITLE_TOO_JUNIOR.exec(title);
  if (t) return `below your level: the title says "${t[0]}" (you have 4 years of experience)`;
  const jd = (job.jdText || '').replace(/\s+/g, ' ').slice(0, 6000);
  const j = JD_TOO_JUNIOR.exec(jd);
  if (j) return `below your level: the description says "${j[0]}" (you have 4 years of experience)`;
  return null;
}
