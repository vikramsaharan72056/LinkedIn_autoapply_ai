import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Your single source of truth for form answers. Edit in the Profile page.
 * Everything the Easy Apply engine types into LinkedIn comes from here,
 * from the Claude assessment, or from the persistent answer bank.
 */
export interface ProfileSettings {
  fullName: string;
  email: string;
  phone: string;
  phoneCountryCode: string;
  city: string;
  state: string;
  country: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  noticePeriod: string;
  noticePeriodDays: number;
  currentCtcLpa: number;
  expectedCtcLpaMin: number;
  expectedCtcLpaMax: number;
  expectedCtcSingleLpa: number;
  totalExperienceYears: number;
  /**
   * First month of full-time work ("2022-11"). When set, totalExperienceYears and the overall-experience entries
   * (full stack, software development...) are worked out from it every time, so they never go stale
   * (2026-11-20: forms still said 3 years after the owner reached 4).
   */
  careerStart?: string;
  /** Per-skill years of experience, lowercase skill -> years. */
  experienceYears: Record<string, number>;
  openToRemote: boolean;
  openToRelocation: boolean;
  requiresVisaSponsorship: boolean;
  legallyAuthorized: boolean;
  highestEducation: string;
  languages: string[];
  gender: string;
  /** Reusable prose for recurring open-text prompts. key -> answer. */
  cannedAnswers: Record<string, string>;
}

export interface AppSettings {
  filters: {
    minSalaryLpa: number;
    requireRemote: boolean;
    targetTechStack: string[];
    targetRoles: string[];
    excludeCompanies: string[];
    maxApplicants: number;
  };
  sessions: {
    linkedinCookie: string;
    githubToken: string;
    githubUsername: string;
  };
  notifications: {
    dailyDigestHour: number;
    enablePushNotifications: boolean;
  };
  autoApply: {
    enabled: boolean;
    requireApprovalForScreeningQA: boolean;
  };
  chrome: {
    /** Preferred DevTools endpoint: the LinkedIn Windows app (9333) or Chrome (9222). */
    cdpUrl: string;
    /** Additional endpoints to try, in order, when the preferred one is not listening. */
    cdpUrls: string[];
    /** Owner rule 2026-11-10: LinkedIn runs in the AutoApply Chrome (like Hirist); true brings back the Windows app (9333). */
    useLinkedInApp?: boolean;
  };
  /** Hirist (hirist.tech) as a second job source and apply channel, driven through the AutoApply Chrome profile. */
  hirist: {
    enabled: boolean;
    /** DevTools endpoint of the AutoApply Chrome (scripts/start-chrome.ps1 -Url https://www.hirist.tech/). */
    cdpUrl: string;
    /** Feed pages read per scan (50 recommended jobs each). */
    feedPages: number;
    /** Job pages opened for details per scan. */
    maxDetailsPerScan: number;
    /** Extra list URLs (category / keyword pages such as https://www.hirist.tech/c/full-stack-jobs) scanned after the feed. */
    listUrls: string[];
  };
  /** The vendored ai-job-search framework (Claude Code workspace), run headless from the Job Search board. */
  jobsearch: {
    enabled: boolean;
    /** Workspace directory; empty = <repo>/jobsearch. */
    dir: string;
    /** Claude Code CLI entry (cli.js or executable); empty = auto-detect the npm install. */
    claudePath: string;
    /** Model override for the headless runs; empty = the CLI default. */
    model: string;
    /** Turn budget floor for runs (each command has its own default). */
    maxTurns: number;
    /** Extra --allowedTools entries beyond the workspace's own allow-list. */
    extraAllowedTools: string[];
  };
  assessment: {
    /** 'claude-desktop' = wait for the MCP session; 'claude-api' = call Anthropic directly. */
    mode: 'claude-desktop' | 'claude-api';
    apiModel: string;
    /** Path to the master resume text (relative to repo root or absolute). */
    masterResumePath: string;
    minScoreToApply: number;
  };
  apply: {
    /** Skip the human confirmation at the Review step. */
    autoSubmit: boolean;
    /** No submission (manual or Autopilot) until the owner has verified the tailored resume on the board or the phone. */
    requireResumeVerification: boolean;
    /** At most this many applications to one company in 30 days; a role already applied to is never applied to again (2026-12-29, default 2). */
    maxApplicationsPerCompany?: number;
    /** Skip a role already applied to when it is posted again (off: the owner applies to reposts, 2026-12-29). */
    skipReposts?: boolean;
    uncheckFollowCompany: boolean;
    maxWizardSteps: number;
    confirmationTimeoutSec: number;
    /** How long to wait for the user to answer an unknown form question (then fall back to a default). */
    questionTimeoutSec: number;
  };
  autopilot: {
    /** Master switch for unattended operation. */
    enabled: boolean;
    /** Assess new jobs automatically (Claude API mode; Desktop mode can only queue). */
    assess: boolean;
    /** Apply automatically to assessed jobs that pass the guard rails below. */
    apply: boolean;
    minPreScoreToAssess: number;
    /** Claude score needed for an unattended submit. */
    minScoreToApply: number;
    requireVerdictApply: boolean;
    /** Submit even when some answers are low-confidence defaults (not recommended). */
    allowLowConfidenceAnswers: boolean;
    dailyApplyCap: number;
    cycleMinutes: number;
    maxAssessPerCycle: number;
    maxApplyPerCycle: number;
    /** Force-restart the LinkedIn app when its DevTools port stops answering. */
    restartLinkedInAppWhenWedged: boolean;
    /** Hours between automatic "People who are hiring for your role" scans (0 = off). */
    scanHiringContactsEveryHours: number;
    /** Import jobs from LinkedIn notifications (Windows toasts each cycle, Notifications page every N hours). */
    scanNotifications: boolean;
    scanNotificationsPageEveryHours: number;
  };
  /** Timing system: every N hours a session runs the whole pipeline for a fixed window while the owner is alerted. */
  schedule: {
    enabled: boolean;
    everyHours: number;
    windowMinutes: number;
    /** No sessions / spoken alerts between these hours (24h clock; equal values = off). */
    quietHoursStart: number;
    quietHoursEnd: number;
    /** LinkedIn job search URLs scanned in every session. */
    searchUrls: string[];
    maxJobsPerSearch: number;
    /** Minutes a session spends scanning searches before applying (default 15); searches rotate across sessions. */
    searchMinutes?: number;
    /** Fixed daily start times, local "HH:MM" (owner 2026-12-29: 08:30 and 16:30). When set, they replace everyHours. */
    startTimes?: string[];
    /** Owner 2026-12-29: no time window; a session ends only when nothing is left to apply or assess (or no progress for 30 min). */
    untilDone?: boolean;
    /** Safety ceiling for an untilDone session, in hours (default 6). */
    maxHours?: number;
  };
  /** Owner alerts: spoken (Windows text-to-speech) + Windows toast + board banner, or the phone's alarm. */
  alerts: {
    /** Where the attention alarm goes: the PC (speech + toast), the phone app (alarm notification), or both. */
    target: 'pc' | 'phone' | 'both';
    speak: boolean;
    toast: boolean;
    /** Installed Windows voice name, empty = default. */
    voice: string;
    repeat: number;
    intervalSec: number;
  };
  /** Daily LinkedIn post: written by Claude Desktop from voice.md + master resume, approved on the board. */
  posts: {
    enabled: boolean;
    /** Path to voice.md, relative to backend/ (or absolute). */
    voicePath: string;
    topics: string[];
    hashtags: string[];
    productBlurb: string;
    /** Post type per weekday, Sunday first. */
    rotation: string[];
    /** 'card' renders a hook-line card image for every post; 'none' posts text only. */
    image: 'card' | 'none';
    footerLine: string;
    /** Bottom-right brand text when the post mentions Veltora / otherwise. */
    brandLine: string;
    brandLineDefault: string;
    accent: string;
    /** Owner rule 2026-11-10: sessions publish a clean draft without the approve tap (false = approve on the board). */
    autoPublish?: boolean;
  };
  /** HR outreach. autoSend (owner rule 2026-11-10): messages to accepted contacts go out without the Send click. */
  outreach?: { autoSend?: boolean; autoSendPostEmails?: boolean };
  emailAlerts: {
    /** Poll the mailbox for LinkedIn job-alert emails. Credentials live in .env (EMAIL_*). */
    enabled: boolean;
    pollMinutes: number;
    /** Only emails from these senders are treated as alerts. */
    senders: string[];
    /** Mailbox folder to watch. */
    folder: string;
    /** Open the alert's "See all jobs" link in the LinkedIn host and scan it. */
    autoScan: boolean;
    /** Also open each job linked in the email that the scan did not cover. */
    captureLinkedJobs: boolean;
    maxJobsPerAlert: number;
    /** Queue scanned jobs with pre-score >= this for Claude Desktop (0 = off). */
    autoQueueMinPreScore: number;
    /** Mark processed alert emails as read. */
    markSeen: boolean;
    /** How far back to look on the first run. */
    lookbackDays: number;
    /** On later runs, only emails received within this many minutes are considered. */
    recentWindowMinutes: number;
    /** Max job pages opened in LinkedIn per check (details for the rest are filled on later checks). */
    maxDetailsPerCheck: number;
    /** Also run the "See all jobs" scan when the email already lists job links (slower). */
    scanSeeAllWhenLinksPresent: boolean;
  };
  /** Access from other devices (the Android app): requests that do not come from this PC must carry the token. */
  security: {
    /** Generated on first start when empty; shown on the board's Settings page. */
    apiToken: string;
  };
  profile: ProfileSettings;
}

const DEFAULT_PROFILE: ProfileSettings = {
  fullName: 'Vikram Singh',
  email: 'candidate@example.com',
  phone: '9876500002',
  phoneCountryCode: '+91',
  city: 'Ahmedabad',
  state: 'Gujarat',
  country: 'India',
  linkedinUrl: 'https://linkedin.com/in/vikram-singh-saharan',
  githubUrl: 'https://github.com/vikramsaharan72056',
  portfolioUrl: 'https://vikramsaharan72056.github.io/portfolio-new',
  noticePeriod: 'Immediate Joiner',
  noticePeriodDays: 0,
  currentCtcLpa: 6,
  expectedCtcLpaMin: 9,
  expectedCtcLpaMax: 12,
  expectedCtcSingleLpa: 10,
  totalExperienceYears: 3,
  experienceYears: {
    react: 3,
    'next.js': 3,
    nextjs: 3,
    'node.js': 3,
    node: 3,
    nestjs: 3,
    typescript: 3,
    javascript: 3,
    python: 3,
    fastapi: 2,
    aws: 3,
    postgresql: 3,
    postgres: 3,
    mongodb: 3,
    redis: 2,
    docker: 2,
    'ai/llm': 3,
    llm: 3,
    rag: 2,
    langchain: 2,
  },
  openToRemote: true,
  openToRelocation: true,
  requiresVisaSponsorship: false,
  legallyAuthorized: true,
  highestEducation: "Bachelor's Degree",
  languages: ['English', 'Hindi'],
  gender: 'Male',
  cannedAnswers: {
    why_interested:
      'I build production AI-powered full-stack systems end to end: RAG pipelines, multi-model LLM orchestration, and the React / NestJS / AWS stack around them.',
    saas_experience: 'Yes. I have built and shipped multi-tenant SaaS platforms.',
    ai_products:
      'Yes. Production RAG pipeline, multi-model LLM orchestration and AI chatbots.',
    preferred_location: 'Ahmedabad, India (open to remote)',
  },
};

const DEFAULT_SETTINGS: AppSettings = {
  filters: {
    minSalaryLpa: 10,
    requireRemote: false,
    targetTechStack: [
      'NestJS',
      'React',
      'TypeScript',
      'Node.js',
      'Next.js',
      'AWS',
      'PostgreSQL',
      'LangChain',
      'LLM',
      'RAG',
    ],
    targetRoles: [
      'Full Stack',
      'Fullstack',
      'AI Engineer',
      'Backend',
      'Software Engineer',
      'Node',
      'React',
      'MERN',
    ],
    excludeCompanies: [],
    maxApplicants: 0,
  },
  sessions: {
    linkedinCookie: '',
    githubToken: '',
    githubUsername: '',
  },
  notifications: {
    dailyDigestHour: 9,
    enablePushNotifications: false,
  },
  autoApply: {
    enabled: false,
    requireApprovalForScreeningQA: true,
  },
  chrome: {
    cdpUrl: 'http://127.0.0.1:9222',
    cdpUrls: [],
    useLinkedInApp: false,
  },
  hirist: {
    enabled: true,
    cdpUrl: 'http://127.0.0.1:9222',
    feedPages: 2,
    maxDetailsPerScan: 40,
    listUrls: [],
  },
  jobsearch: {
    enabled: true,
    dir: '',
    claudePath: '',
    model: '',
    maxTurns: 0,
    // The workspace's own allow-list has no LaTeX / shell helpers; /apply's compile-and-inspect step needs these.
    extraAllowedTools: ['Bash(lualatex:*)', 'Bash(xelatex:*)', 'Bash(latexmk:*)', 'Bash(pdfinfo:*)', 'Bash(pdftotext:*)', 'Bash(cd:*)', 'Bash(ls:*)', 'Bash(mkdir:*)', 'Bash(cp:*)', 'Bash(mv:*)', 'Bash(rm:*)', 'Bash(git status:*)', 'Bash(git check-ignore:*)', 'Bash(git diff:*)', 'Bash(git log:*)'],
  },
  assessment: {
    mode: 'claude-desktop',
    apiModel: 'claude-sonnet-5-5',
    masterResumePath: '../resumes/Master_Resume.txt',
    minScoreToApply: 60,
  },
  apply: {
    autoSubmit: false,
    requireResumeVerification: true,
    uncheckFollowCompany: true,
    maxWizardSteps: 20,
    confirmationTimeoutSec: 900,
    questionTimeoutSec: 300,
  },
  autopilot: {
    enabled: false,
    assess: true,
    apply: true,
    minPreScoreToAssess: 60,
    minScoreToApply: 75,
    requireVerdictApply: true,
    allowLowConfidenceAnswers: false,
    dailyApplyCap: 10,
    cycleMinutes: 10,
    maxAssessPerCycle: 5,
    maxApplyPerCycle: 3,
    restartLinkedInAppWhenWedged: true,
    scanHiringContactsEveryHours: 6,
    scanNotifications: true,
    scanNotificationsPageEveryHours: 2,
  },
  schedule: {
    enabled: false,
    everyHours: 3,
    windowMinutes: 30,
    quietHoursStart: 23,
    quietHoursEnd: 7,
    searchUrls: [],
    maxJobsPerSearch: 25,
  },
  alerts: {
    target: 'pc',
    speak: true,
    toast: true,
    voice: '',
    repeat: 3,
    intervalSec: 40,
  },
  posts: {
    enabled: true,
    voicePath: '../resumes/voice.md',
    topics: [
      'Gen AI engineering: what it takes to ship LLM features to real users',
      'LLMs and NLP: prompts, retrieval, evaluation, guardrails',
      'LangChain and LangGraph in production',
      'Deep learning and machine learning fundamentals, explained from practice',
      'Python backends for AI: FastAPI, async jobs, pgvector',
      'MERN stack and NestJS: building the product around the model',
      'Veltora: a YouTube channel that runs itself (AI scripts, voice, footage, publishing)',
      'AutoApply: an agent that finds, assesses and applies to jobs with Claude',
      'Lessons from this week of building, with a number',
    ],
    hashtags: ['#GenAI', '#LLM', '#LangChain', '#LangGraph', '#MachineLearning', '#DeepLearning', '#Python', '#MERN', '#NLP', '#BuildInPublic', '#AIEngineering'],
    productBlurb:
      'Veltora (veltora.tech / app.veltora.tech) is an AI-powered YouTube automation platform for faceless channels: AI-generated scripts, cloned voice narration, smart stock footage, FFmpeg encoding and one-click auto-publishing on a daily scheduler. The dashboard tells you what happened instead of asking you to do things.',
    rotation: ['Opinion', 'Teach', 'Proof', 'Opinion', 'Teach', 'Story', 'Offer'],
    image: 'card',
    footerLine: 'Vikram Singh  -  AI Full Stack Engineer',
    brandLine: 'veltora.tech',
    brandLineDefault: 'linkedin.com/in/vikram-singh-saharan',
    accent: '#7C5CFF',
  },
  emailAlerts: {
    enabled: false,
    pollMinutes: 5,
    senders: ['jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'jobs-listings@linkedin.com'],
    folder: 'INBOX',
    autoScan: true,
    captureLinkedJobs: true,
    maxJobsPerAlert: 25,
    autoQueueMinPreScore: 0,
    markSeen: true,
    lookbackDays: 2,
    recentWindowMinutes: 30,
    maxDetailsPerCheck: 40,
    scanSeeAllWhenLinksPresent: false,
  },
  security: {
    apiToken: '',
  },
  profile: DEFAULT_PROFILE,
};

function deepMerge<T>(base: T, partial: any): T {
  if (partial === undefined || partial === null) return base;
  if (Array.isArray(base) || typeof base !== 'object' || base === null) {
    return partial as T;
  }
  const out: any = { ...base };
  for (const key of Object.keys(partial)) {
    const bv = (base as any)[key];
    const pv = partial[key];
    if (
      bv &&
      typeof bv === 'object' &&
      !Array.isArray(bv) &&
      pv &&
      typeof pv === 'object' &&
      !Array.isArray(pv)
    ) {
      out[key] = deepMerge(bv, pv);
    } else {
      out[key] = pv;
    }
  }
  return out;
}

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  private readonly settingsPath: string;

  constructor() {
    // settings.json lives at backend/settings.json
    this.settingsPath = path.resolve(process.cwd(), 'settings.json');
  }

  private read(): AppSettings {
    try {
      if (!fs.existsSync(this.settingsPath)) {
        this.logger.log('settings.json not found; creating with defaults');
        this.persist(DEFAULT_SETTINGS);
        return deepMerge(DEFAULT_SETTINGS, {});
      }
      const raw = fs.readFileSync(this.settingsPath, 'utf-8');
      // Fill any sections missing from older settings files with defaults.
      return deepMerge(DEFAULT_SETTINGS, JSON.parse(raw));
    } catch (err: any) {
      this.logger.error(`Failed to read settings: ${err.message}`);
      return deepMerge(DEFAULT_SETTINGS, {});
    }
  }

  private persist(settings: AppSettings): void {
    fs.writeFileSync(
      this.settingsPath,
      JSON.stringify(settings, null, 2),
      'utf-8',
    );
  }

  getSettings(): AppSettings {
    const settings = this.read();
    const masked = {
      ...settings,
      sessions: { ...settings.sessions },
    };
    if (
      masked.sessions.linkedinCookie &&
      masked.sessions.linkedinCookie.length > 20
    ) {
      masked.sessions.linkedinCookie =
        masked.sessions.linkedinCookie.substring(0, 20) + '...';
    }
    if (
      masked.sessions.githubToken &&
      masked.sessions.githubToken.length > 10
    ) {
      masked.sessions.githubToken =
        masked.sessions.githubToken.substring(0, 10) + '...';
    }
    return masked;
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const current = this.read();
    const merged = deepMerge(current, partial);
    this.persist(merged);
    return this.getSettings();
  }

  resetSettings(): AppSettings {
    this.persist(deepMerge(DEFAULT_SETTINGS, {}));
    return this.getSettings();
  }

  // Used by other services to read raw (unmasked) settings
  getRaw(): AppSettings {
    return this.read();
  }

  getProfile(): ProfileSettings {
    const p = this.read().profile;
    const years = SettingsService.yearsSince(p.careerStart);
    if (years === null) return p;
    // Overall experience follows the career start; a skill entry is only raised when it was the old overall figure.
    const OVERALL = ['full stack', 'full-stack', 'web development', 'software development', 'software engineering'];
    const exp = { ...(p.experienceYears || {}) };
    for (const k of OVERALL) if (exp[k] === undefined || exp[k] < years) exp[k] = years;
    return { ...p, totalExperienceYears: Math.max(years, 0), experienceYears: exp };
  }

  /** Whole years since "YYYY-MM" (Nov 2022 -> 4 in Nov 2026); null when not set. */
  static yearsSince(start: string | undefined, now: Date = new Date()): number | null {
    const m = String(start || '').match(/^(\d{4})-(\d{1,2})$/);
    if (!m) return null;
    const months = (now.getFullYear() - +m[1]) * 12 + (now.getMonth() + 1 - +m[2]);
    return months < 0 ? null : Math.floor(months / 12);
  }
}
