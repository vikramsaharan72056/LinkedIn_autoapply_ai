import { splitFirstComment, ungroundedNumbers } from './post-facts';

const facts = 'RAG pipeline serving 1,000+ users and 10,000+ documents, with 60ms API response time. Nearly 4 years (Nov 2022 – present).';

describe('ungroundedNumbers', () => {
  it('flags numbers the master does not contain (2026-11-10 draft)', () => {
    expect(ungroundedNumbers('A new Python backend setup takes just 20 minutes instead of 5 hours.', facts)).toEqual(['20 minutes', '5 hours']);
  });
  it('accepts numbers from the facts, years, small counts and hashtags', () => {
    expect(ungroundedNumbers('Served 1000+ users and 10,000 documents at 60ms. Since 2022. 2 lessons. #Web3 https://x.io/123456', facts)).toEqual([]);
  });
});

describe('splitFirstComment', () => {
  it('moves a "First comment:" line out of the post', () => {
    expect(splitFirstComment('First comment: https://veltora.tech\nI do not use Make.com.\n\nWhy.')).toEqual({ text: 'I do not use Make.com.\n\nWhy.', firstComment: 'https://veltora.tech' });
  });
});
