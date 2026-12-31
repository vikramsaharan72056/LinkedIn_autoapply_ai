import { rejectAnswer } from './answer-guard';
describe('German short-answer questions (2026-12-29 RockstarDevelopers)', () => {
  it('a count is not "needs sentences"', () => {
    expect(rejectAnswer({ label: 'In wie vielen Projekten hast du barrierefreie Oberflächen nach WCAG oder BITV umgesetzt?', type: 'text', options: [] } as any, '5', 'local-model')).toBeNull();
    expect(rejectAnswer({ label: 'Wie viele Jahre arbeitest du nach Ausbildung oder Studium als Entwickler (ohne Werkstudentenzeit)?', type: 'text', options: [] } as any, '4', 'local-model')).toBeNull();
  });
  it('a German salary in EUR must be believable', () => {
    expect(rejectAnswer({ label: 'Was ist Deine jährliche Gehaltserwartung in EUR?', type: 'text', options: [] } as any, '20', 'local-model')).toMatch(/not a believable/);
    expect(rejectAnswer({ label: 'Was ist Deine jährliche Gehaltserwartung in EUR?', type: 'text', options: [] } as any, '22000', 'local-model')).toBeNull();
  });
  it('describe questions still need sentences', () => {
    expect(rejectAnswer({ label: 'Beschreibe in zwei Sätzen ein Projekt, in dem du technische Anforderungen aufgenommen und Risiken bewertet hast. Was war deine Rolle?', type: 'textarea', options: [] } as any, 'React', 'local-model')).toMatch(/needs sentences/);
  });
});
