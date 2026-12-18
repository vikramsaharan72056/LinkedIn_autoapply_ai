import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { Profile, ProfileSource } from '../../database/entities/profile.entity';

@Injectable()
export class ProfileSyncerService {
  private readonly logger = new Logger(ProfileSyncerService.name);

  constructor(
    @InjectRepository(Profile)
    private readonly profileRepo: Repository<Profile>,
    private readonly configService: ConfigService,
  ) {}

  async syncGitHub(): Promise<Profile> {
    const token = this.configService.get<string>('GITHUB_TOKEN');
    const username = this.configService.get<string>('GITHUB_USERNAME');

    this.logger.log(`Syncing GitHub profile for @${username}`);

    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    // Fetch repos
    const { data: repos } = await axios.get(
      `https://api.github.com/users/${username}/repos?sort=updated&per_page=30`,
      { headers },
    );

    // Fetch pinned repos via GraphQL (if token available)
    const projects: {
      name: string;
      description: string;
      techStack: string[];
      url: string;
      stars: number;
      readme?: string;
    }[] = [];
    for (const repo of repos) {
      const project: any = {
        name: repo.name,
        description: repo.description || '',
        techStack: [repo.language].filter(Boolean),
        url: repo.html_url,
        stars: repo.stargazers_count,
      };

      // Try fetching README
      try {
        const { data: readme } = await axios.get(
          `https://api.github.com/repos/${username}/${repo.name}/readme`,
          { headers },
        );
        const readmeContent = Buffer.from(readme.content, 'base64').toString(
          'utf-8',
        );
        project.readme = readmeContent.substring(0, 1000); // First 1000 chars
      } catch {}

      // Fetch languages
      try {
        const { data: langs } = await axios.get(
          `https://api.github.com/repos/${username}/${repo.name}/languages`,
          { headers },
        );
        project.techStack = Object.keys(langs);
      } catch {}

      projects.push(project);
    }

    const existingProfile = await this.profileRepo.findOne({
      where: { source: ProfileSource.GITHUB },
    });

    const profile =
      existingProfile ||
      this.profileRepo.create({ source: ProfileSource.GITHUB });

    profile.rawData = { repos, projects };
    profile.projects = projects.map((p) => ({
      name: p.name,
      description: p.description,
      techStack: p.techStack,
      url: p.url,
    }));
    profile.skills = [
      ...new Set(projects.flatMap((p) => p.techStack).filter(Boolean)),
    ];
    profile.syncedAt = new Date();

    return await this.profileRepo.save(profile);
  }

  async getLinkedInProfile(): Promise<Profile | null> {
    return this.profileRepo.findOne({
      where: { source: ProfileSource.LINKEDIN },
    });
  }

  async updateLinkedInProfile(data: {
    skills: string[];
    experience: any[];
    projects: any[];
    education: any[];
    summary: string;
    resumeText: string;
  }): Promise<Profile> {
    const existing = await this.profileRepo.findOne({
      where: { source: ProfileSource.LINKEDIN },
    });

    const profile =
      existing || this.profileRepo.create({ source: ProfileSource.LINKEDIN });
    Object.assign(profile, { ...data, syncedAt: new Date() });

    return await this.profileRepo.save(profile);
  }

  async buildMasterResumeText(): Promise<string> {
    const [linkedin, github] = await Promise.all([
      this.profileRepo.findOne({ where: { source: ProfileSource.LINKEDIN } }),
      this.profileRepo.findOne({ where: { source: ProfileSource.GITHUB } }),
    ]);

    if (!linkedin && !github) return '';

    const parts: string[] = [];

    if (linkedin) {
      if (linkedin.summary)
        parts.push(`PROFESSIONAL SUMMARY:\n${linkedin.summary}`);

      if (linkedin.experience?.length) {
        parts.push(
          'EXPERIENCE:\n' +
            linkedin.experience
              .map(
                (e) =>
                  `${e.role} at ${e.company} (${e.duration})\n${e.achievements?.map((a: string) => `• ${a}`).join('\n') || ''}`,
              )
              .join('\n\n'),
        );
      }

      if (linkedin.skills?.length) {
        parts.push(`SKILLS: ${linkedin.skills.join(', ')}`);
      }

      if (linkedin.education?.length) {
        parts.push(
          'EDUCATION:\n' +
            linkedin.education
              .map((e) => `${e.degree} — ${e.institution} (${e.year})`)
              .join('\n'),
        );
      }
    }

    if (github?.projects?.length) {
      parts.push(
        'NOTABLE PROJECTS (GitHub):\n' +
          github.projects
            .slice(0, 6)
            .map(
              (p) =>
                `• ${p.name}: ${p.description} [${p.techStack?.join(', ')}] ${p.url || ''}`,
            )
            .join('\n'),
      );
    }

    return parts.join('\n\n');
  }
}
