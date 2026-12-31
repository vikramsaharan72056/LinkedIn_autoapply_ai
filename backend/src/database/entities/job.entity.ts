import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export enum JobPlatform {
  LINKEDIN = 'linkedin',
  NAUKRI = 'naukri',
  INSTAHIRE = 'instahire',
  WELLFOUND = 'wellfound',
  INDEED = 'indeed',
  GLASSDOOR = 'glassdoor',
  CUTSHORT = 'cutshort',
  INTERNSHALA = 'internshala',
  YC_JOBS = 'yc_jobs',
  HIRIST = 'hirist',
  OTHER = 'other',
}

export enum FilterResult {
  PASSED = 'passed',
  FAILED_SALARY = 'failed_salary',
  FAILED_REMOTE = 'failed_remote',
  FAILED_TECH_STACK = 'failed_tech_stack',
  FAILED_ROLE = 'failed_role',
  PENDING = 'pending',
}

/** Where a job sits in the Claude assessment pipeline. */
export enum AssessmentStatus {
  NONE = 'none',
  PENDING = 'pending',
  DONE = 'done',
  SKIPPED = 'skipped',
}

@Entity('jobs')
export class Job {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  url: string;

  /** LinkedIn numeric job id (from /jobs/view/<id> or currentJobId). */
  @Index()
  @Column({ nullable: true })
  linkedinJobId: string;

  @Column()
  title: string;

  @Column()
  company: string;

  @Column({ type: 'enum', enum: JobPlatform, default: JobPlatform.OTHER })
  platform: JobPlatform;

  /** Where we first saw the job: 'scan' (LinkedIn list), 'email' (job-alert email), 'url' (pasted). */
  @Column({ default: 'scan' })
  source: string;

  @Column({ nullable: true })
  salaryRaw: string;

  @Column({ type: 'float', nullable: true })
  salaryParsedLpa: number;

  @Column({ default: false })
  isRemote: boolean;

  @Column({ default: false })
  isEasyApply: boolean;

  /** LinkedIn already shows this job as "Applied" for the logged-in user. */
  @Column({ default: false })
  alreadyApplied: boolean;

  /** Posting shows "No longer accepting applications" (or was removed). */
  @Column({ default: false })
  isClosed: boolean;

  @Column({ nullable: true })
  applicantsText: string;

  /** Posting guard verdict on the description text: 'none' | 'low' (hidden characters) | 'high' (instructions aimed at a model). */
  @Column({ nullable: true })
  guardRisk: string;

  @Column('text', { array: true, default: [] })
  guardFindings: string[];

  @Column({ nullable: true })
  postedText: string;

  /** When the posting went up (from postedText at the time it was read); drives the Hirist freshness rule. */
  @Column({ type: 'timestamptz', nullable: true })
  postedAt: Date | null;

  /** Hirist: posted "through a third party tool", so no recruiter reads applications on Hirist. */
  @Column({ type: 'boolean', nullable: true })
  viaThirdParty: boolean | null;

  /** Experience range as the portal states it, e.g. "3 - 6 yrs" (Hirist list cards and job pages). */
  @Column({ type: 'varchar', length: 40, nullable: true })
  experienceText: string | null;

  @Column({ type: 'text', nullable: true })
  jdText: string;

  @Column('text', { array: true, default: [] })
  techStack: string[];

  @Column({ nullable: true })
  applyUrl: string;

  @Column({ nullable: true })
  location: string;

  @Column({ type: 'enum', enum: FilterResult, default: FilterResult.PENDING })
  filterResult: FilterResult;

  @Column({ type: 'text', nullable: true })
  filterReason: string;

  /** Fast local relevance score (0-100) computed at scan time. */
  @Column({ type: 'int', nullable: true })
  preScore: number;

  @Column('text', { array: true, default: [] })
  preScoreReasons: string[];

  @Column({
    type: 'enum',
    enum: AssessmentStatus,
    default: AssessmentStatus.NONE,
  })
  assessmentStatus: AssessmentStatus;

  /** "Assess first": a higher value puts the job at the top of the Claude Desktop queue (0 = normal order by pre-score). */
  @Column({ type: 'int', default: 0 })
  assessPriority: number;

  /**
   * Owner rule 2026-12-28: the owner shared this job himself (screenshot to his own WhatsApp). Applied with NO judging:
   * no score, scope, experience, stack, abroad, pay or posting-guard checks. Only closed / already applied stop it.
   */
  @Column({ type: 'boolean', default: false })
  ownerShared: boolean;

  /** Full structured assessment returned by Claude (Desktop or API). */
  @Column({ type: 'jsonb', nullable: true })
  assessment: Record<string, any>;

  @Column({ type: 'int', nullable: true })
  assessmentScore: number;

  @Column({ nullable: true })
  assessmentVerdict: string;

  /** 'claude-desktop' | 'claude-api' */
  @Column({ nullable: true })
  assessedBy: string;

  @Column({ nullable: true })
  assessedAt: Date;

  @CreateDateColumn()
  scrapedAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
