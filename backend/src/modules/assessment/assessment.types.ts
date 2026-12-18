import { z } from 'zod';

/**
 * The contract between Claude (Desktop via MCP, or API) and this app.
 * Everything downstream (PDF, Easy Apply answers, cover letter) is built from it.
 */
export const TailoredResumeSchema = z.object({
  name: z.string().min(1),
  headline: z.string().default(''),
  contact: z
    .object({
      email: z.string().default(''),
      phone: z.string().default(''),
      location: z.string().default(''),
      linkedin: z.string().default(''),
      github: z.string().default(''),
      portfolio: z.string().default(''),
    })
    .default({ email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' }),
  summary: z.string().default(''),
  skills: z
    .array(z.object({ category: z.string(), items: z.array(z.string()) }))
    .default([]),
  experience: z
    .array(
      z.object({
        company: z.string(),
        role: z.string(),
        location: z.string().default(''),
        duration: z.string().default(''),
        bullets: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string(),
        tech: z.array(z.string()).default([]),
        url: z.string().default(''),
        /** Where/when it happened, as in the master: "Brainerhub Solutions · Jan 2025 – Apr 2026". */
        context: z.string().default(''),
        bullets: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  education: z
    .array(
      z.object({
        institution: z.string(),
        degree: z.string().default(''),
        year: z.string().default(''),
      }),
    )
    .default([]),
  certifications: z.array(z.string()).default([]),
});

export const AssessmentSchema = z.object({
  score: z.number().min(0).max(100),
  verdict: z.enum(['apply', 'maybe', 'skip']),
  summary: z.string().default(''),
  reasons: z.array(z.string()).default([]),
  matchedSkills: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  redFlags: z.array(z.string()).default([]),
  /** Local judge only: the job-description coverage report (local-judge/jd-analysis.ts JdCoverage + score parts). */
  coverage: z.any().optional(),
  /** Resume variant this was based on, e.g. "AI" or "MERN". Informational. */
  resumeVariant: z.string().default(''),
  resume: TailoredResumeSchema,
  coverLetter: z.string().default(''),
  /** Short note to the recruiter for the LinkedIn message box, if any. */
  recruiterMessage: z.string().default(''),
  /** About 100 words, sent as a LinkedIn message to the HR contact AFTER applying (only when the user presses Send). */
  hrMessage: z.string().default(''),
  /** Pre-answered screening questions Claude expects for this job. */
  screeningAnswers: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
        confidence: z.number().min(0).max(1).optional(),
      }),
    )
    .default([]),
});

export type TailoredResume = z.infer<typeof TailoredResumeSchema>;
export type Assessment = z.infer<typeof AssessmentSchema>;

/** Human-readable description of the schema, embedded in prompts and MCP tool docs. */
export const ASSESSMENT_SCHEMA_DOC = `{
  "score": 0-100 (fit of the candidate for this job),
  "verdict": "apply" | "maybe" | "skip",
  "summary": "2-3 sentence assessment",
  "reasons": ["why this score"],
  "matchedSkills": ["skills from the master resume the JD asks for"],
  "gaps": ["JD requirements the candidate lacks"],
  "redFlags": ["anything suspicious about the posting"],
  "resumeVariant": "AI" | "MERN" | "NodeJS" | "Frontend" | "Master",
  "resume": {
    "name": "", "headline": "",
    "contact": {"email": "", "phone": "", "location": "", "linkedin": "", "github": "", "portfolio": ""},
    "summary": "90-130 words (4-6 lines) rewritten for THIS job at the depth of the master's summary, truthful to the master resume; wrap 2-4 key metrics or phrases in **double asterisks** for bold",
    "skills": [{"category": "Frontend", "items": ["React", "..."]}],
    "experience": [{"company": "", "role": "", "location": "City, Country (Remote)", "duration": "Mon YYYY – Mon YYYY or Mon YYYY – Present, optionally followed by a remark in parentheses such as (part-time contract)", "bullets": ["nearly all of the master's bullets for this role (see RESUME DEPTH TARGETS), each a full sentence of 18-35 words keeping the master's stack names, numbers and scale, reworded and reordered so the JD's keywords lead, never invented, never cut to a fragment; wrap the 1-2 strongest phrases of each bullet in **double asterisks** for bold"]}],
    "projects": [{"name": "at least 4 of the master's 7 KEY PROJECTS, every one whose stack or domain overlaps the JD", "tech": ["the master's stack for that project, 3+ items"], "url": "", "context": "source · period exactly as in the master, e.g. Private client work · Jan 2025 – Apr 2026", "bullets": ["2-3 per project, the master's bullets reworded for the JD as full 12+ word sentences, metrics kept; **bold** the strongest phrase"]}],
    "education": [{"institution": "", "degree": "", "year": ""}],
    "certifications": []
  },
  "coverLetter": "under 250 words, specific to the company and role",
  "recruiterMessage": "max 3 sentences",
  "hrMessage": "about 100 words, first person, to the recruiter/HR contact after applying: which role you applied for, two concrete proofs from the master resume that match the JD, availability (notice period), one polite line inviting a conversation. No links, no flattery, no em dashes.",
  "screeningAnswers": [{"question": "Years of experience with React?", "answer": "3", "confidence": 0.9}]
}`;

export function validateAssessment(input: unknown): Assessment {
  const result = AssessmentSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 8)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid assessment payload: ${issues}`);
  }
  return result.data;
}
