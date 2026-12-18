import { AnswerService } from './answer.service';
import { locationForJob } from './job-location';

// Location questions: open to relocation must never become "I live there" (CAW, 9 Nov 2026).
const profile: any = { city: 'Ahmedabad', state: 'Gujarat', country: 'India', openToRelocation: true, openToRemote: true, experienceYears: {}, cannedAnswers: {} };
const svc: any = new AnswerService({ getProfile: () => profile } as any, {} as any);
const ask = (label: string, options: string[] = [], type = options.length ? 'radio' : 'text') => svc.fromProfile({ label, type, options }, options)?.answer;

describe('location by job (owner rule 2026-11-09)', () => {
  const askFor = (jobLocation: string, label: string, options: string[] = []) =>
    svc.fromProfile({ label, type: options.length ? 'radio' : 'text', options }, options, locationForJob(jobLocation))?.answer;

  it('gives Gurugram for Haryana/Delhi/Chandigarh jobs, Ahmedabad for Gujarat, ready to relocate elsewhere', () => {
    expect(locationForJob('Gurgaon, Haryana, India').label).toBe('Gurugram, Haryana, India');
    expect(locationForJob('Noida, Uttar Pradesh').city).toBe('Gurugram');
    expect(locationForJob('Chandigarh').city).toBe('Gurugram');
    expect(locationForJob('Gandhinagar, Gujarat').label).toBe('Ahmedabad, Gujarat, India');
    expect(locationForJob('Bengaluru, Karnataka').label).toBe('India (Ready to relocate)');
    expect(locationForJob('').label).toBe('India (Ready to relocate)');
  });

  it('answers per job', () => {
    expect(askFor('New Delhi, Delhi', 'Current location')).toBe('Gurugram, Haryana, India');
    expect(askFor('Ahmedabad, Gujarat', 'Current location')).toBe('Ahmedabad, Gujarat, India');
    expect(askFor('Pune, Maharashtra', 'Current location')).toBe('Gurugram, Haryana, India (ready to relocate)');
    expect(askFor('Noida', 'Are you currently based in Noida/Delhi NCR?', ['Yes', 'No'])).toBe('Yes');
    expect(askFor('Pune', 'Are you currently living in Pune?', ['Yes', 'No'])).toBe('No');
    expect(askFor('Pune', 'Are you willing to relocate to Pune?', ['Yes', 'No'])).toBe('Yes');
  });
});

describe('location answers', () => {
  it('picks the relocation option over "Yes, I\'m in <city>"', () => {
    expect(ask('Are you working onsite in Hyderabad? You may also have to travel to client locations whenever required', ["Yes, I'm in Hyderabad", 'No', 'I can relocate to Hyderabad'])).toBe('I can relocate to Hyderabad');
  });

  it('answers "currently living in" truthfully and relocation questions with the profile', () => {
    expect(ask('Are you currently living in Pune?', ['Yes', 'No'])).toBe('No');
    expect(ask('Are you currently located in Bangalore or willing to work in Bangalore?', ['Yes', 'No'])).toBe('Yes');
    expect(ask('Are you open to relocate to Hyderabad or Vizag?', ['Yes', 'No'])).toBe('Yes');
    expect(ask('Are you comfortable working on-site in Hyderabad?', ['Yes', 'No'])).toBe('Yes');
    expect(ask('Are you currently based in Ahmedabad?', ['Yes', 'No'])).toBe('Yes');
  });
});
