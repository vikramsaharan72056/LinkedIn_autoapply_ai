import { fixNotice, nameMatches, noticeSentence } from './message-facts';

describe('fixNotice', () => {
  it('replaces "My notice period is 30 days" with the profile value', () => {
    const r = fixNotice('At PhoenixLabs, I handled backend work. My notice period is 30 days. I look forward to it.', 0);
    expect(r.changed).toBe(true);
    expect(r.text).toBe('At PhoenixLabs, I handled backend work. I can join immediately. I look forward to it.');
  });
  it('replaces "I can join within 30 days."', () => {
    expect(fixNotice('Hi. I can join within 30 days. Thanks.', 0).text).toBe('Hi. I can join immediately. Thanks.');
  });
  it('keeps a correct statement unchanged', () => {
    expect(fixNotice('Hi. I can join immediately. Thanks.', 0).changed).toBe(false);
  });
  it('drops a second notice statement', () => {
    const r = fixNotice('My notice period is 30 days. I am serving my notice now. Thanks.', 0);
    expect(r.text).toBe('I can join immediately. Thanks.');
  });
  it('uses days when the profile has them', () => {
    expect(fixNotice('I can join within 30 days.', 15).text).toBe('I can join within 15 days.');
    expect(noticeSentence(0)).toBe('I can join immediately.');
  });
  it('leaves messages without a notice statement alone', () => {
    const t = 'Hello, I have just applied for the role.\nThanks\nVikram';
    expect(fixNotice(t, 0)).toEqual({ text: t, changed: false });
  });
});

describe('nameMatches', () => {
  it('matches a LinkedIn initial surname', () => {
    expect(nameMatches('Bibi Hajeera', 'Bibi H.')).toBe(true);
    expect(nameMatches('hajeera', 'Bibi H.', 'https://www.linkedin.com/in/bibi-h-8032b6356/')).toBe(true);
    expect(nameMatches('bibi', 'Bibi H.')).toBe(true);
  });
  it('matches full names and prefixes', () => {
    expect(nameMatches('Anastasio Cardozo', 'Anastasio Cardozo')).toBe(true);
    expect(nameMatches('anast', 'Anastasio Cardozo')).toBe(true);
  });
  it('does not match other people', () => {
    expect(nameMatches('Bibi Hajeera', 'Bibi Khan')).toBe(false);
    expect(nameMatches('Ridin', 'Vinita S.')).toBe(false);
  });
});
