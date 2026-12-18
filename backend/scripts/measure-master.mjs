// Prints how the master resume is measured and the depth targets derived from it: node scripts/measure-master.mjs
import fs from 'node:fs';
import path from 'node:path';
const mod = await import('../src/modules/assessment/resume-targets.ts');
const file = process.argv[2] || path.resolve(process.cwd(), '..', 'resumes', 'Master_Resume.txt');
const m = mod.measureMaster(fs.readFileSync(file, 'utf8'));
const t = mod.targetsFrom(m);
console.log('MASTER', JSON.stringify({ words: m.words, summaryWords: m.summaryWords, skillGroups: m.skillGroups, skillItems: m.skillItems, roles: m.roles.map((r) => `${r.company} [${r.title}]: ${r.bullets} bullets, ${r.words} words`), experienceBullets: m.experienceBullets, experienceWords: m.experienceWords, avgBulletWords: m.avgBulletWords, projects: m.projects.map((p) => `${p.name}: ${p.bullets} bullets, ${p.words} words`), educationEntries: m.educationEntries }, null, 1));
console.log('TARGETS', JSON.stringify(t, null, 1));
console.log('\n' + mod.describeTargets(m, t));
