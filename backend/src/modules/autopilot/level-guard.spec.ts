import { levelProblem } from './level-guard';

describe('level guard (owner 2026-12-31: no intern roles at 4 years of experience)', () => {
  it('drops the CoinsLive intern role and other junior programmes', () => {
    expect(levelProblem({ title: 'Full Stack AI Engineer Intern', jdText: 'one-month training program' })).toMatch(/Intern/);
    expect(levelProblem({ title: 'AI Engineering Internship' })).toMatch(/Internship/);
    expect(levelProblem({ title: 'Graduate Developer' })).toMatch(/Graduate Developer/);
    expect(levelProblem({ title: 'Software Engineer Trainee' })).toMatch(/Trainee/);
    expect(levelProblem({ title: 'MERN Stack Intern' })).not.toBeNull();
    expect(levelProblem({ title: 'Entry-Level Backend Developer' })).not.toBeNull();
    expect(levelProblem({ title: 'Werkstudent Softwareentwicklung' })).not.toBeNull();
    expect(levelProblem({ title: 'Full Stack Developer', jdText: 'This is a paid internship with a monthly stipend of 15,000.' })).toMatch(/description/);
  });

  it('keeps real roles, including words that only look similar', () => {
    expect(levelProblem({ title: 'Senior Full Stack Engineer', jdText: 'Work with internal tools and international teams. 3-5 years.' })).toBeNull();
    expect(levelProblem({ title: 'AI Engineer', jdText: 'You will mentor interns and build internal platforms.' })).toBeNull();
    expect(levelProblem({ title: 'Backend Developer - Node.js (3-5 yrs)' })).toBeNull();
    expect(levelProblem({ title: 'Full Stack Engineer', jdText: '10-15 years of experience' })).toBeNull();
  });

  it('never judges a job the owner shared', () => {
    expect(levelProblem({ title: 'Full Stack AI Engineer Intern', ownerShared: true })).toBeNull();
  });
});
