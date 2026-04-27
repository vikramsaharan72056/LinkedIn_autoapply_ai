import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum ProfileSource {
  LINKEDIN = 'linkedin',
  GITHUB = 'github',
}

@Entity('profiles')
export class Profile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: ProfileSource, unique: true })
  source: ProfileSource;

  @Column({ type: 'jsonb', nullable: true })
  rawData: Record<string, any>;

  @Column('text', { array: true, default: [] })
  skills: string[];

  @Column({ type: 'jsonb', nullable: true })
  experience: {
    company: string;
    role: string;
    duration: string;
    achievements: string[];
  }[];

  @Column({ type: 'jsonb', nullable: true })
  projects: {
    name: string;
    description: string;
    techStack: string[];
    url?: string;
  }[];

  @Column({ type: 'jsonb', nullable: true })
  education: {
    institution: string;
    degree: string;
    year: string;
  }[];

  @Column({ type: 'text', nullable: true })
  summary: string;

  @Column({ type: 'text', nullable: true })
  resumeText: string;

  @Column({ nullable: true })
  syncedAt: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
