import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

export enum JobAlertStatus {
  NEW = 'new',
  /** Parsed, but no LinkedIn host was connected to open the links. Retried on the next check. */
  PENDING_BROWSER = 'pending_browser',
  PROCESSED = 'processed',
  FAILED = 'failed',
}

/** One LinkedIn job-alert email and what we extracted from it. */
@Entity('job_alerts')
export class JobAlert {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column()
  messageId: string;

  @Column({ nullable: true })
  subject: string;

  @Column({ nullable: true })
  sender: string;

  @Column({ nullable: true })
  receivedAt: Date;

  /** Normalised "See all jobs" search URL from the email, if present. */
  @Column({ nullable: true })
  seeAllUrl: string;

  /** LinkedIn job ids linked directly in the email. */
  @Column('text', { array: true, default: [] })
  jobIds: string[];

  /** job id -> title / company / location as printed in the email. */
  @Column({ type: 'jsonb', nullable: true })
  jobsMeta: Record<string, { title?: string; company?: string; location?: string }>;

  @Column({ type: 'int', default: 0 })
  jobsFound: number;

  @Column({ type: 'enum', enum: JobAlertStatus, default: JobAlertStatus.NEW })
  status: JobAlertStatus;

  @Column({ type: 'text', nullable: true })
  error: string;

  @Column({ nullable: true })
  processedAt: Date;

  @CreateDateColumn()
  createdAt: Date;
}
