import { isHiringCompanyEmploymentQuestion as q } from './answer-guard';

// Owner incident 2026-12-31: "employed at JDE Peet's" was answered Yes (also DAZN, Nielsen).
describe('isHiringCompanyEmploymentQuestion', () => {
  it('catches questions about working for the hiring company', () => {
    expect(q("Are you currently employed at Keurig Dr Pepper / JDE Peet\u2019s or any of their affiliates?", "JDE Peet's")).toBe(true);
    expect(q('Are you currently working for an existing DAZN entity?', 'DAZN')).toBe(true);
    expect(q('Are you currently employed by Nielsen or have you previously worked for the company as an employee, contractor and/or temporary associate?', 'Nielsen')).toBe(true);
    expect(q('Were you previously employed with Jiostar?', 'JioStar')).toBe(true);
    expect(q('Have you ever worked for us before?', 'Acme')).toBe(true);
  });

  it('leaves other questions alone', () => {
    expect(q('This role will work 8:00am - 6:00pm PST. Does that work for you?', 'Acme')).toBe(false);
    expect(q('Why do you want to work with us?', 'Acme')).toBe(false);
    expect(q('Are you currently employed?', 'Acme')).toBe(false);
    expect(q('Do you have any family members or friends currently working at JDE?', 'JDE')).toBe(false);
    expect(q('Are you legally authorized to work in the US?', 'Acme')).toBe(false);
    expect(q('How many years have you worked with React?', 'Acme')).toBe(false);
    expect(q('Have you independently architected and built large-scale data or entity platforms that are currently running in production?', 'Acme')).toBe(false);
    expect(q('Have you ever worked for Kaseya (as an employee, intern, or contractor)?', 'Kaseya')).toBe(true);
  });
});
