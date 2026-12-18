import { TailoredResume } from '../assessment/assessment.types';
import { hasTerm, termsOf } from './retarget';

/**
 * Reads a job description the way a recruiter would, without a model: which tools it asks for and how strongly
 * (title > required/responsibilities > nice-to-have > company blurb; perks ignored), which of them the owner has
 * (anywhere in the master resume, through aliases), which they do not (flagged hard when the master's own facts say
 * "No production experience with ..."), tools offered as alternatives ("Azure or AWS"), and the business domain.
 */

export interface Concept {
  key: string;
  /** Lower-case names matched as whole words (hasTerm). */
  aliases: string[];
  /** For names that are ordinary words (Go): a case-sensitive pattern instead. */
  re?: RegExp;
}

const C = (key: string, ...aliases: string[]): Concept => ({ key, aliases: [...new Set([key.toLowerCase(), ...aliases])] });

/** Tools and fields a job may ask for. Anything not here (or not in the master's skills) is invisible to the judge. */
export const CATALOG: Concept[] = [
  // Languages
  C('JavaScript', 'es6', 'ecmascript'),
  C('TypeScript'),
  C('Python'),
  C('Java', 'j2ee', 'jvm'),
  { key: 'Go', aliases: ['golang'], re: /(?<![A-Za-z])Go(?![A-Za-z])(?=\s*(?:,|\/|\)|\band\b|\bor\b|lang))|(?<=(?:,|\/|\()\s*)Go(?![A-Za-z])/ },
  C('Rust'),
  C('C#', 'c sharp'),
  C('.NET', 'dotnet', 'asp.net', '.net core'),
  C('C++', 'cpp'),
  C('PHP'),
  C('Laravel'),
  C('Ruby'),
  C('Rails', 'ruby on rails'),
  C('Scala'),
  C('Kotlin'),
  C('Swift'),
  C('Dart'),
  C('Elixir'),
  // Frontend
  C('React', 'react.js', 'reactjs'),
  C('Next.js', 'nextjs', 'next js'),
  C('Angular', 'angularjs'),
  C('Vue', 'vue.js', 'vuejs', 'nuxt'),
  C('Svelte'),
  C('Redux'),
  C('Zustand'),
  C('Tailwind CSS', 'tailwind', 'tailwindcss'),
  C('HTML', 'html5'),
  C('CSS', 'css3', 'scss', 'sass'),
  C('Vite'),
  C('Webpack'),
  C('React Native', 'expo'),
  C('Flutter'),
  C('Electron', 'electron.js'),
  C('jQuery'),
  C('GraphQL', 'apollo'),
  C('WebSockets', 'websocket', 'socket.io'),
  // Backend
  C('Node.js', 'node', 'nodejs'),
  C('NestJS', 'nest.js'),
  C('Express.js', 'express.js', 'expressjs'),
  C('FastAPI'),
  C('Django'),
  C('Flask'),
  C('Spring Boot', 'spring', 'springboot'),
  C('Celery'),
  C('REST APIs', 'rest api', 'rest apis', 'restful', 'rest-based'),
  C('Microservices', 'microservice', 'micro-services'),
  C('gRPC'),
  C('JWT'),
  C('OAuth', 'oauth2', 'oauth 2.0', 'openid connect'),
  C('Pydantic'),
  C('SQLAlchemy'),
  C('Database migrations', 'migrations', 'alembic'),
  // Data
  C('PostgreSQL', 'postgres', 'postgresql'),
  C('MySQL'),
  C('SQL Server', 'mssql', 't-sql', 'tsql'),
  C('SQL'),
  C('MongoDB', 'mongo', 'mongoose'),
  C('Redis'),
  C('DynamoDB'),
  C('Firebase', 'firestore'),
  C('Supabase'),
  C('SQLite'),
  C('Elasticsearch', 'elastic search', 'opensearch'),
  C('Cassandra'),
  C('Snowflake'),
  C('BigQuery'),
  C('Spark', 'pyspark', 'apache spark'),
  C('Kafka'),
  C('RabbitMQ'),
  C('Airflow'),
  C('dbt'),
  C('Prisma'),
  C('TypeORM'),
  C('pgvector'),
  C('Vector databases', 'vector database', 'vector db', 'vector store', 'pinecone', 'weaviate', 'qdrant', 'chromadb', 'milvus', 'faiss'),
  // Cloud and DevOps
  C('AWS', 'amazon web services'),
  C('EC2'),
  C('S3'),
  C('Lambda', 'aws lambda'),
  C('RDS'),
  C('ECS'),
  C('SQS'),
  C('SNS'),
  C('CloudWatch'),
  C('API Gateway'),
  C('Step Functions'),
  C('Cognito'),
  C('Azure', 'azure sql', 'azure devops', 'azure functions'),
  C('GCP', 'google cloud', 'google cloud platform'),
  C('Docker', 'containers', 'containerization', 'containerisation', 'dockerized'),
  C('Kubernetes', 'k8s', 'eks', 'aks', 'gke'),
  C('Terraform'),
  C('Ansible'),
  C('Jenkins'),
  C('GitHub Actions'),
  C('GitLab CI', 'gitlab'),
  C('CI/CD', 'ci cd', 'ci/cd pipelines', 'continuous integration', 'continuous delivery'),
  C('NGINX'),
  C('Linux'),
  C('Vercel'),
  C('Serverless'),
  C('Prometheus'),
  C('Grafana'),
  C('Datadog'),
  // Testing
  C('Jest'),
  C('pytest'),
  C('Playwright'),
  C('Cypress'),
  C('Selenium'),
  C('React Testing Library'),
  C('Unit testing', 'unit tests', 'unit test', 'integration tests', 'automated tests'),
  C('TDD', 'test-driven', 'test driven'),
  // AI
  C('LLM', 'llms', 'large language model', 'large language models', 'generative ai', 'genai', 'gen ai', 'gen-ai'),
  C('RAG', 'retrieval augmented generation', 'retrieval-augmented generation'),
  C('LangChain'),
  C('LangGraph'),
  C('LlamaIndex'),
  C('OpenAI', 'gpt-4', 'gpt', 'chatgpt', 'openai api'),
  C('Claude', 'anthropic'),
  C('Gemini'),
  C('Prompt engineering', 'prompt design', 'prompting'),
  C('AI agents', 'ai agent', 'agentic', 'autonomous agents', 'multi-agent', 'llm agents'),
  C('Embeddings', 'embedding'),
  C('Fine-tuning', 'fine tuning', 'finetuning', 'lora'),
  C('Hugging Face', 'huggingface'),
  C('PyTorch'),
  C('TensorFlow'),
  C('scikit-learn', 'sklearn'),
  C('MLOps'),
  C('Computer vision', 'opencv'),
  C('NLP', 'natural language processing'),
  C('n8n'),
  C('MCP', 'model context protocol'),
  // Business tools
  C('Shopify'),
  C('Stripe'),
  C('HubSpot'),
  C('Salesforce'),
  C('SAP'),
  C('Power BI', 'powerbi'),
  C('Tableau'),
  C('Make.com', 'integromat'),
  C('Zapier'),
  C('Web3', 'blockchain', 'solidity', 'smart contract', 'smart contracts', 'ethereum'),
];

/** Tools that stand in for each other: "Azure or AWS" is an alternative only within one of these groups. */
const ALT_GROUPS: string[][] = [
  ['AWS', 'Azure', 'GCP'],
  ['React', 'Angular', 'Vue', 'Svelte', 'Next.js'],
  ['Node.js', 'Python', 'Java', 'Go', '.NET', 'C#', 'Ruby', 'PHP', 'Rust', 'Scala', 'Kotlin', 'TypeScript', 'JavaScript'],
  ['NestJS', 'Express.js', 'FastAPI', 'Django', 'Flask', 'Spring Boot', 'Rails', 'Laravel'],
  ['PostgreSQL', 'MySQL', 'SQL Server', 'SQL', 'MongoDB', 'DynamoDB', 'Cassandra', 'Snowflake', 'BigQuery', 'Firebase', 'Supabase'],
  ['Kafka', 'RabbitMQ', 'SQS', 'SNS', 'Redis'],
  ['GitHub Actions', 'GitLab CI', 'Jenkins', 'CI/CD'],
  ['Kubernetes', 'ECS', 'Serverless'],
  ['LangChain', 'LangGraph', 'LlamaIndex'],
  ['OpenAI', 'Claude', 'Gemini'],
  ['React Native', 'Flutter', 'Kotlin', 'Swift'],
  ['PyTorch', 'TensorFlow', 'scikit-learn'],
  ['HubSpot', 'Salesforce'],
  ['pgvector', 'Vector databases', 'Elasticsearch'],
  ['Jest', 'pytest', 'Playwright', 'Cypress', 'Selenium'],
  ['Prometheus', 'Grafana', 'Datadog', 'CloudWatch'],
];
const sameGroup = (a: string, b: string) => ALT_GROUPS.some((g) => g.includes(a) && g.includes(b));

export const conceptIn =(text: string, c: Concept): boolean => (c.re ? c.re.test(text) : false) || c.aliases.some((a) => hasTerm(text, a));

export interface Domain {
  key: string;
  re: RegExp;
}

/** Business domains, matched in the job text (not perks) and in each role and project of the master. */
export const DOMAINS: Domain[] = [
  { key: 'healthcare', re: /\b(healthcare|health-?tech|medical|patients?|clinical|clinicians?|hospitals?|pharmac(?:y|ies|eutical)|hipaa|ehr|emr|telehealth|value-based care)\b/i },
  { key: 'e-commerce', re: /\b(e-?commerce|shopify|online stores?|marketplaces?|d2c|merchants?)\b/i },
  { key: 'content and media', re: /\b(youtube|video (?:content|generation|platform)|content (?:creation|automation|creators?)|creator economy)\b/i },
  { key: 'fintech', re: /\b(fintech|payments? (?:platform|processing|gateway)|banking|lending|neobank|insurtech)\b/i },
  { key: 'recruiting', re: /\b(recruit(?:ing|ment) (?:platform|software|automation|tech)|hr-?tech|applicant tracking|job[- ]applications?)\b/i },
  { key: 'B2B SaaS', re: /\b(saas|multi-tenant)\b/i },
];

export const domainsIn = (text: string): string[] => DOMAINS.filter((d) => d.re.test(text)).map((d) => d.key);

/** What the master says about the owner, built once per run. */
export interface MasterProfile {
  resume: TailoredResume;
  /** Lower-case text of the whole resume (summary, skills, roles, projects): what "has" is checked against. */
  text: string;
  /** Catalog concepts plus master skill items the catalog does not cover. */
  vocabulary: Concept[];
  /** Concept keys the master has. */
  have: Set<string>;
  /** Concept keys the master's facts rule out ("No production experience with ..."). */
  hardGaps: Set<string>;
  domains: string[];
}

export function buildProfile(resume: TailoredResume, rawMaster: string): MasterProfile {
  const text = [
    resume.headline,
    resume.summary,
    ...resume.skills.map((g) => g.items.join(', ')),
    ...resume.experience.map((e) => `${e.role} ${e.bullets.join(' ')}`),
    ...resume.projects.map((p) => `${p.name} ${p.tech.join(' ')} ${p.bullets.join(' ')}`),
    // The owner's facts ("has deployed AI agents in production"), minus the line listing what they have not used.
    (rawMaster.split(/^CANDIDATE FACTS/m)[1] || '').replace(/no production experience with [^.\n]+/i, ''),
  ].join('\n');
  const vocabulary = [...CATALOG];
  for (const g of resume.skills) {
    for (const item of g.items) {
      if (CATALOG.some((c) => conceptIn(item, c))) continue;
      const aliases = termsOf(item).filter((t) => t.length >= 3);
      if (aliases.length) vocabulary.push({ key: item, aliases });
    }
  }
  const have = new Set(vocabulary.filter((c) => conceptIn(text, c)).map((c) => c.key));
  const hardGaps = new Set<string>();
  const m = rawMaster.match(/no production experience with ([^.\n]+)/i);
  if (m) {
    for (const name of m[1].split(/,|\band\b|\bor\b/)) {
      const n = name.trim();
      const c = n && CATALOG.find((x) => x.key.toLowerCase() === n.toLowerCase() || conceptIn(n, x));
      if (c) {
        hardGaps.add(c.key);
        have.delete(c.key);
      }
    }
  }
  return { resume, text, vocabulary, have, hardGaps, domains: domainsIn(text) };
}

export type Where = 'title' | 'core' | 'preferred' | 'about' | 'perks';
export const WEIGHT: Record<Where, number> = { title: 2, core: 1, preferred: 0.4, about: 0.2, perks: 0 };

const PERKS = /^(benefits?|perks|what we offer|we offer|compensation|salary|why (?:join|work|us)|equal opportunity|eeo|life at|our (?:culture|values|mission)|how to apply|location|work (?:mode|location|schedule))\b/i;
const PREFERRED = /^(nice[- ]to[- ]haves?|good[- ]to[- ]haves?|preferred|bonus|plus|desired|desirable|added advantage|it'?s a plus|extra credit|optional)\b/i;
const ABOUT = /^(about (?:us|the company|company)|about (?!the (?:job|role|position)\b)[A-Z]|who we are|company overview|our story)/i;
const CORE = /^(about the (?:job|role|position)|requirements?|qualifications?|must[- ]haves?|key skills|skills|technical|tech stack|stack|what you'?ll (?:need|bring|do|work on)|what we'?re looking for|who you are|you (?:have|bring|will)|responsibilit|key responsibilit|role|position|job (?:description|summary)|the role|experience|what you|your (?:role|skills|experience)|minimum|basic|required|essential)/i;
/** A company blurb line that is really about the role ("We are looking for ... hands-on experience in React"). */
const ROLE_INLINE = /\b(we are looking for|we're looking for|looking for an?|ideal candidate|you will|you'll|hands-on|experience (?:in|with)|proficien\w*|required|must have)\b/i;
const PREF_INLINE = /\b(nice to have|good to have|preferred|is a plus|a plus|bonus points?|added advantage|desirable|exposure to|familiarity with|would be great)\b/i;

function headingKind(raw: string): Where | null {
  const t = raw.trim().replace(/^[^A-Za-z0-9]+/, '').replace(/[:：\-–—*#\s]+$/, '').trim();
  if (!t || t.length > 60) return null;
  if (/[.!?]$/.test(raw.trim()) && t.split(/\s+/).length > 6) return null;
  if (PERKS.test(t)) return 'perks';
  if (PREFERRED.test(t)) return 'preferred';
  if (ABOUT.test(t)) return 'about';
  if (CORE.test(t)) return 'core';
  return null;
}

/** Each line of the description with the part of the posting it belongs to. */
export function sectionLines(jd: string): { line: string; where: Where }[] {
  const out: { line: string; where: Where }[] = [];
  let section: Where = 'core';
  for (const raw of (jd || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const kind = headingKind(line);
    if (kind) {
      section = kind;
      continue;
    }
    // "Nice to have: Kafka, Redis" / "Location: Pune" label one line; the section around it goes on.
    const lead = line.match(/^([^:]{2,50}):\s*(.+)$/);
    const leadKind = lead ? headingKind(lead[1]) : null;
    if (lead && leadKind) {
      out.push({ line: lead[2], where: leadKind });
      continue;
    }
    const where: Where = section === 'about' && ROLE_INLINE.test(line) ? 'core' : section;
    out.push({ line, where: where === 'core' && PREF_INLINE.test(line) ? 'preferred' : where });
  }
  return out;
}

export interface CovItem {
  term: string;
  where: Where;
  weight: number;
  /** Lines naming it. */
  count: number;
  /** Not in the master's own facts. */
  hard?: boolean;
  /** Asked for as an alternative to something the owner has ("Azure or AWS"). */
  alt?: string;
}

export interface JdCoverage {
  matched: CovItem[];
  missing: CovItem[];
  /** Required (title or core) tools the owner has / that the job asks for, alternatives left out. */
  mustMatched: number;
  mustTotal: number;
  coverage: number;
  domains: string[];
  domainMatch: string[];
  titleHit: boolean;
}

/** Where a concept is named in a line: [start, end) of each mention. */
function spans(line: string, c: Concept): [number, number][] {
  const out: [number, number][] = [];
  const pats = c.aliases.map((a) => {
    const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${/^[a-z0-9]/.test(a) ? '(?<![a-z0-9])' : ''}${esc}${/[a-z0-9]$/.test(a) ? '(?![a-z0-9])' : ''}`, 'gi');
  });
  if (c.re) pats.push(new RegExp(c.re.source, 'g'));
  for (const re of pats) for (const m of line.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/**
 * A tool the owner lacks, offered next to one they have as "X or Y", "X/Y" or "X, Y or Z": returns the one they have.
 * Only the text between the two names counts (short, no sentence break), so "Kubernetes ... WebSockets" is not one.
 */
const near = (line: string, c: Concept, profile: MasterProfile): string | undefined => {
  const mine = spans(line, c);
  for (const o of profile.vocabulary) {
    if (o.key === c.key || !profile.have.has(o.key) || !sameGroup(c.key, o.key)) continue;
    for (const [s1, e1] of mine) {
      for (const [s2, e2] of spans(line, o)) {
        const between = s2 >= e1 ? line.slice(e1, s2) : e2 <= s1 ? line.slice(e2, s1) : null;
        if (between === null || between.length > 30 || /[.;:()]/.test(between)) continue;
        if (/\bor\b|\/|\beither\b/i.test(between)) return o.key;
        // "Azure, AWS or GCP": a comma between them, with an "or" closing the same list.
        if (/^\s*,\s*$/.test(between) && /^[^.;:]{0,40}\bor\b/i.test(line.slice(Math.max(e1, e2)))) return o.key;
      }
    }
  }
  return undefined;
};

export function analyseJob(profile: MasterProfile, title: string, jd: string): JdCoverage {
  const lines = [{ line: title || '', where: 'title' as Where }, ...sectionLines(jd)];
  const matched: CovItem[] = [];
  const missing: CovItem[] = [];
  for (const c of profile.vocabulary) {
    let best: Where | null = null;
    let count = 0;
    let alt: string | undefined;
    let altEverywhere = true;
    for (const { line, where } of lines) {
      if (where === 'perks' || !conceptIn(line, c)) continue;
      count++;
      if (!best || WEIGHT[where] > WEIGHT[best]) best = where;
      if (!profile.have.has(c.key)) {
        const a = near(line, c, profile);
        if (a) alt = a;
        else altEverywhere = false;
      }
    }
    if (!best) continue;
    const item: CovItem = { term: c.key, where: best, weight: WEIGHT[best], count };
    if (profile.have.has(c.key)) matched.push(item);
    else missing.push({ ...item, ...(profile.hardGaps.has(c.key) ? { hard: true } : {}), ...(alt && altEverywhere ? { alt } : {}) });
  }
  const byWeight = (a: CovItem, b: CovItem) => b.weight - a.weight || b.count - a.count;
  matched.sort(byWeight);
  missing.sort(byWeight);
  const mustMatched = matched.filter((m) => m.weight >= 1).length;
  const mustMissing = missing.filter((m) => m.weight >= 1 && !m.alt).length;
  const mustTotal = mustMatched + mustMissing;
  const domainText = lines.filter((l) => l.where !== 'perks').map((l) => l.line).join('\n');
  const domains = domainsIn(domainText);
  return {
    matched,
    missing,
    mustMatched,
    mustTotal,
    coverage: mustTotal ? mustMatched / mustTotal : 0,
    domains,
    domainMatch: domains.filter((d) => profile.domains.includes(d)),
    titleHit: matched.some((m) => m.where === 'title'),
  };
}

/** Weight of a piece of resume text for this job: the required tools it names, plus the job's domain. */
export function relevance(text: string, cov: JdCoverage, profile: MasterProfile): number {
  let s = 0;
  for (const m of cov.matched) {
    const c = profile.vocabulary.find((v) => v.key === m.term);
    if (c && conceptIn(text, c)) s += m.weight;
  }
  for (const d of cov.domainMatch) if (DOMAINS.find((x) => x.key === d)!.re.test(text)) s += 1.5;
  return s;
}
