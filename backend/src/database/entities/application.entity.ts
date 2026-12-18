import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Job } from './job.entity';

export enum ApplicationStatus {
  /** Assessment done, materials ready, not yet applied. */
  ASSESSED = 'assessed',
  /** Wizard is being filled right now. */
  APPLYING = 'applying',
  /** Wizard reached the Review step and is waiting for the user to confirm. */
  AWAITING_CONFIRMATION = 'awaiting_confirmation',
  APPLIED = 'applied',
  FAILED = 'failed',
  SKIPPED = 'skipped',
  VIEWED = 'viewed',
  SHORTLISTED = 'shortlisted',
  INTERVIEW_SCHEDULED = 'interview_scheduled',
  INTERVIEW_DONE = 'interview_done',
  OFFER = 'offer',
  REJECTED = 'rejected',
  WITHDRAWN = 'withdrawn',
  /** Legacy status kept for existing rows created by the URL pipeline. */
  PENDING_REVIEW = 'pending_review',
}

export type AnswerSource =
  | 'assessment'
  | 'answer-bank'
  | 'profile'
  | 'claude'
  | 'local-model'
  | 'default'
  | 'user'
  | 'unanswered';

export interface ScreeningAnswer {
  question: string;
  answer: string;
  confidence?: number;
  source?: AnswerSource;
  options?: string[];
}

@Entity('applications')
export class Application {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Job, { eager: true })
  @JoinColumn({ name: 'job_id' })
  job: Job;

  @Column({ name: 'job_id' })
  jobId: string;

  @Column({
    type: 'enum',
    enum: ApplicationStatus,
    default: ApplicationStatus.ASSESSED,
  })
  status: ApplicationStatus;

  @Column({ type: 'text', nullable: true })
  coverLetter: string;

  /** Absolute path of the generated tailored resume PDF. */
  @Column({ nullable: true })
  resumePath: string;

  /** When the owner verified the tailored resume on the board or the phone; required before any submission. Reset whenever a new PDF is generated. */
  @Column({ type: 'timestamp', nullable: true })
  resumeVerifiedAt: Date | null;

  /** Automatic check of the tailored PDF (page count, text layer, contact details, JD keyword coverage); ok=false blocks submission. */
  @Column({ type: 'jsonb', nullable: true })
  resumeCheck: Record<string, any> | null;

  /** Structured tailored resume returned by the assessment. */
  @Column({ type: 'jsonb', nullable: true })
  resumeJson: Record<string, any>;

  @Column({ type: 'jsonb', nullable: true })
  screeningQA: ScreeningAnswer[];

  /** Screenshot taken at the Review step, before Submit. */
  @Column({ nullable: true })
  screenshotPath: string;

  /** True only when LinkedIn's "application was sent" confirmation was seen. */
  @Column({ default: false })
  submissionConfirmed: boolean;

  @Column({ nullable: true })
  responseAt: Date;

  @Column({ type: 'text', nullable: true })
  notes: string;

  @Column({ default: false })
  followUpSent: boolean;

  @Column({ nullable: true })
  followUpSentAt: Date;

  /** Set when the application is actually submitted. */
  @Column({ nullable: true })
  appliedAt: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
