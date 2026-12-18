import { CATALOG, conceptIn, JdCoverage, MasterProfile } from './jd-analysis';

/**
 * Headline + summary versions for the top of the resume (owner choice 2026-10-31: approve a few versions once, the
 * rules pick one per job). Written from the master's own facts; only approved versions are ever used, and a version
 * that names a tool or a number the master does not have cannot be approved.
 */
export interface SummaryVariant {
  id: string;
  label: string;
  headline: string;
  summary: string;
  /** Catalog tools that make a job lean this way (weighted by where the job names them). */
  focus: string[];
  /** Used only when the job is in one of these domains (jd-analysis DOMAINS keys). */
  requireDomain?: string[];
  approved: boolean;
  approvedAt?: string;
}

export const DEFAULT_VARIANTS: SummaryVariant[] = [
  {
    id: 'ai',
    label: 'AI / LLM',
    headline: 'Full Stack AI Engineer · RAG Pipelines & LLM Orchestration · AI Agents in Production · Python / FastAPI / React / AWS',
    summary:
      'Full Stack Engineer with 4 years (Nov 2022 – present) building AI-powered products end-to-end. Built a RAG pipeline with multi-model LLM orchestration (GPT-4, Claude, Gemini), LangChain and pgvector on a platform serving 1,000+ users and 10,000+ documents, with 60ms API response time. Founding Engineer of Veltora Tech, a multi-model AI pipeline (FastAPI, Celery, LangChain) that generates video scripts, AI-narrated YouTube content and synchronised Next.js blog posts on a daily scheduler. Hands-on with prompt engineering, hallucination mitigation and AI agents in production, on Python, Node.js, React and AWS. Uses Claude and GitHub Copilot daily to move faster and ship clean, maintainable code.',
    focus: ['LLM', 'RAG', 'LangChain', 'LangGraph', 'OpenAI', 'Claude', 'Gemini', 'AI agents', 'Prompt engineering', 'Vector databases', 'pgvector', 'Embeddings', 'Python', 'FastAPI'],
    approved: false,
  },
  {
    id: 'js',
    label: 'MERN / JavaScript full stack',
    headline: 'Full Stack Engineer · React / Next.js / Node.js / NestJS / TypeScript · MongoDB & PostgreSQL · AWS',
    summary:
      'Full Stack Engineer with 4 years (Nov 2022 – present) shipping production web applications end-to-end in TypeScript: React and Next.js frontends with Redux and Tailwind CSS, Node.js, NestJS and Express.js backends, on MongoDB, PostgreSQL and AWS. Built AI-powered product search, a recommendation engine and chatbot automations deployed across 200+ Shopify merchant stores, and a reusable React component library maintained across multiple client deployments. Architected NestJS microservices on PostgreSQL with 60ms API response time. Backend-heavy engineer on Blume Health, a medical e-commerce platform, building HubSpot, pharmacy and delivery integrations. Comfortable owning features from architecture to production, independently, in remote and on-site teams.',
    focus: ['React', 'Next.js', 'Node.js', 'Express.js', 'NestJS', 'TypeScript', 'JavaScript', 'MongoDB', 'Redux', 'Tailwind CSS', 'GraphQL'],
    approved: false,
  },
  {
    id: 'python',
    label: 'Python backend',
    headline: 'Backend-Heavy Full Stack Engineer · Python / FastAPI / Celery · PostgreSQL · AWS · LLM Integrations',
    summary:
      'Full Stack Engineer with 4 years (Nov 2022 – present), backend-heavy: APIs, data models and async workers in Python (FastAPI, Pydantic, SQLAlchemy, Alembic, Celery) and Node.js, on PostgreSQL, Redis and AWS (EC2, S3, Lambda, RDS). Cut API response time to 60ms through PostgreSQL query optimisation, indexing, connection pooling and async workflow restructuring; built Lambda-triggered RDS provisioning for a fully isolated multi-tenant architecture, and JWT and OAuth2 authentication with role-based access control. Founding Engineer of Veltora Tech, a multi-tenant FastAPI SaaS with Celery workers, per-user pipeline isolation and Stripe billing. Writes tests with pytest and Jest and ships through Docker and CI/CD.',
    focus: ['Python', 'FastAPI', 'Django', 'Flask', 'Celery', 'Pydantic', 'SQLAlchemy', 'Database migrations', 'PostgreSQL', 'Redis', 'pytest', 'Microservices', 'REST APIs'],
    approved: false,
  },
  {
    id: 'health',
    label: 'Healthcare',
    headline: 'Full Stack Engineer · Healthcare & Medical Platforms · Python / Node.js / React · PostgreSQL · AWS · LLM / RAG',
    summary:
      'Full Stack Engineer with 4 years (Nov 2022 – present), most recently on two medical products. Backend-heavy engineer on Blume Health, a medical e-commerce platform: order fulfilment, prescriptions and shipment tracking through SignatureRx, Thuisapotheek and AfterShip, and business automation moved from Make.com into in-house code. Before that, built the AI orchestration layer of a medical bill negotiation platform: a RAG pipeline with GPT-4, LangChain and pgvector guiding patients through billing disputes, 1,000+ users and 10,000+ bills analysed, 60ms API response time, with secure data handling, role-based access control and CloudWatch monitoring. Works across Python, Node.js, React, PostgreSQL and AWS.',
    focus: ['Python', 'Node.js', 'React', 'PostgreSQL', 'AWS', 'LLM', 'RAG'],
    requireDomain: ['healthcare'],
    approved: false,
  },
];

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/**
 * Problems that block approval: a tool the master does not have, a number the master never states, or a length
 * that would push the resume past two pages (the master's own summary is the yardstick).
 */
export function checkVariant(v: Pick<SummaryVariant, 'headline' | 'summary'>, profile: MasterProfile, rawMaster: string): string[] {
  const problems: string[] = [];
  const text = `${v.headline}\n${v.summary}`;
  const foreign = CATALOG.filter((c) => conceptIn(text, c) && !profile.have.has(c.key)).map((c) => c.key);
  if (foreign.length) problems.push(`Names tools that are not in your master: ${foreign.join(', ')}`);
  const nums = [...new Set(text.match(/\d[\d,.]*\+?%?/g) || [])].filter((n) => !rawMaster.includes(n.replace(/[.,]$/, '')));
  if (nums.length) problems.push(`Numbers your master never states: ${nums.join(', ')}`);
  const limit = Math.round(words(profile.resume.summary) * 1.25);
  if (words(v.summary) > limit) problems.push(`Summary is ${words(v.summary)} words; keep it to ${limit} so the resume stays on two pages`);
  if (v.headline.length > 130) problems.push(`Headline is ${v.headline.length} characters; keep it to 130`);
  return problems;
}

/** How strongly a job leans towards a version: the weight of its focus tools in the job, the title, its domain. */
export function variantScore(v: SummaryVariant, cov: JdCoverage): number {
  if (v.requireDomain && !v.requireDomain.some((d) => cov.domainMatch.includes(d))) return 0;
  const hits = cov.matched.filter((m) => v.focus.includes(m.term));
  const tools = hits.reduce((n, m) => n + m.weight, 0);
  // "Senior Node.JS Developer" is a JavaScript job even when the posting also mentions LLMs.
  const title = hits.some((m) => m.where === 'title') ? 3 : 0;
  return tools + title + (v.requireDomain ? 4 : 0);
}

/** The approved version that fits the job best, or null (the master's own headline and summary stay). */
export function pickVariant(variants: SummaryVariant[], cov: JdCoverage, minScore = 3): { variant: SummaryVariant; score: number } | null {
  let best: { variant: SummaryVariant; score: number } | null = null;
  for (const v of variants) {
    if (!v.approved) continue;
    const score = variantScore(v, cov);
    if (score >= minScore && (!best || score > best.score)) best = { variant: v, score };
  }
  return best;
}
