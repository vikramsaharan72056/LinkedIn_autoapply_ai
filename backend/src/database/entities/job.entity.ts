import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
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

@Entity('jobs')
export class Job {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  url: string;

  @Column()
  title: string;

  @Column()
  company: string;

  @Column({ type: 'enum', enum: JobPlatform, default: JobPlatform.OTHER })
  platform: JobPlatform;

  @Column({ nullable: true })
  salaryRaw: string;

  @Column({ type: 'float', nullable: true })
  salaryParsedLpa: number;

  @Column({ default: false })
  isRemote: boolean;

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

  @CreateDateColumn()
  scrapedAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
