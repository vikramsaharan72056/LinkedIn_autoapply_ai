import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * A freelance / contract lead on the Contracts board (merged from the owner's "Google Jobs" kit, 2026-11-10):
 * found on Himalayas or Hacker News, imported from the kit's live-leads file, or added by hand.
 */
@Entity('contract_leads')
export class ContractLead {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Stable id from the source (Himalayas guid, HN comment id, import key); unique so a hunt never adds twice. */
  @Index({ unique: true })
  @Column()
  externalId: string;

  /** himalayas | hn | xing | import | manual | upwork | wellfound */
  @Column()
  source: string;

  @Column({ default: '' })
  company: string;

  @Column({ default: '' })
  title: string;

  /** The posting. */
  @Column({ type: 'text', default: '' })
  url: string;

  /** Where to apply, when the posting names it. */
  @Column({ type: 'text', nullable: true })
  applyUrl: string | null;

  /** Pay / rate text as posted ("$80-130/hr", "Contract, 6 months"). */
  @Column({ type: 'text', default: '' })
  pay: string;

  /** Who may apply ("India", "Worldwide", "US only"). */
  @Column({ type: 'text', default: '' })
  eligibility: string;

  @Column({ type: 'text', default: '' })
  description: string;

  /** A (strong fit), B (fit with a catch), C (full-time), or '' for hunted leads. */
  @Column({ default: '' })
  tier: string;

  /** Rules verdict: in scope (MERN or Python/AI) and the reasons. */
  @Column({ default: true })
  inScope: boolean;

  @Column({ type: 'int', default: 0 })
  score: number;

  @Column({ type: 'text', default: '' })
  why: string;

  /** new | shortlisted | applied | interview | won | lost | skipped */
  @Index()
  @Column({ default: 'new' })
  status: string;

  @Column({ type: 'timestamp', nullable: true })
  postedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  deadline: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  appliedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  followUpAt: Date | null;

  /** Resume variant / proposal template used. */
  @Column({ type: 'text', default: '' })
  resumeVariant: string;

  @Column({ type: 'text', default: '' })
  notes: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
