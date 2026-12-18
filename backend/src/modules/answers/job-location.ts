/**
 * Which of the owner's locations to give for a job (owner rule 2026-11-09):
 *  - jobs in Haryana, Delhi NCR or Chandigarh  -> Gurugram, Haryana
 *  - jobs in Gujarat                            -> Ahmedabad, Gujarat
 *  - anywhere else (other cities, remote)       -> ready to relocate (based in Gurugram when a city must be named)
 * Used by screening answers, the tailored resume header and employer-site forms.
 */

export type LocationZone = 'ncr' | 'gujarat' | 'other';

export interface JobLocation {
  zone: LocationZone;
  city: string;
  state: string;
  /** Resume header / free-text "current location". */
  label: string;
  /** Free-text "preferred location" answer. */
  preferred: string;
}

const NCR = /\b(haryana|gurugram|gurgaon|delhi|new delhi|ncr|noida|greater noida|ghaziabad|faridabad|sonipat|sonepat|manesar|chandigarh|mohali|panchkula|zirakpur)\b/i;
const GUJARAT = /\b(gujarat|ahmedabad|gandhinagar|gift city|surat|vadodara|baroda|rajkot|anand|bhavnagar|jamnagar)\b/i;

/** Zone named by a piece of text (a job location, or a screening question). */
export function zoneOf(text: string): LocationZone {
  const t = text || '';
  if (NCR.test(t)) return 'ncr';
  if (GUJARAT.test(t)) return 'gujarat';
  return 'other';
}

export function locationForJob(jobLocation: string | null | undefined): JobLocation {
  const zone = zoneOf(jobLocation || '');
  if (zone === 'gujarat') return { zone, city: 'Ahmedabad', state: 'Gujarat', label: 'Ahmedabad, Gujarat, India', preferred: 'Ahmedabad, Gujarat' };
  if (zone === 'ncr') return { zone, city: 'Gurugram', state: 'Haryana', label: 'Gurugram, Haryana, India', preferred: 'Gurugram, Haryana (Delhi NCR)' };
  return { zone, city: 'Gurugram', state: 'Haryana', label: 'India (Ready to relocate)', preferred: 'Anywhere in India (ready to relocate), and remote from anywhere in the world in any time zone' };
}
