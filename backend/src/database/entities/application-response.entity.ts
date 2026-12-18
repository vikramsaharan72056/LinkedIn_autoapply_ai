import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One employer email that answers an application (rejection, view, assessment, interview, recruiter reply...). */
@Entity('application_responses')
export class ApplicationResponse {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column()
  messageId: string;

  /** response-classifier.ts ResponseKind */
  @Column()
  kind: string;

  /** The application it answers; null when no application could be matched with confidence. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  applicationId: string | null;

  /** How it was matched ("company named in the email: X", "linked by the owner"). */
  @Column({ type: 'text', nullable: true })
  matchedBy: string | null;

  @Column()
  fromAddress: string;

  @Column({ default: '' })
  fromName: string;

  @Column({ type: 'text' })
  subject: string;

  @Column({ type: 'text', default: '' })
  snippet: string;

  /** The start of the plain-text body; conversations are grouped by the companies and roles it names. */
  @Column({ type: 'text', default: '' })
  body: string;

  @Column({ type: 'text', nullable: true })
  company: string | null;

  @Column({ type: 'text', nullable: true })
  title: string | null;

  @Column({ type: 'text', nullable: true })
  actionUrl: string | null;

  @Column({ type: 'text', default: '' })
  why: string;

  /** Application status before and after this email (null when it changed nothing). */
  @Column({ type: 'text', nullable: true })
  statusChange: string | null;

  /** True for kinds the owner has to act on; cleared when the owner marks it handled. */
  @Column({ default: false })
  needsOwner: boolean;

  @Column({ type: 'timestamp', nullable: true })
  handledAt: Date | null;

  @Index()
  @Column({ type: 'timestamp' })
  receivedAt: Date;

  @CreateDateColumn()
  createdAt: Date;
}
