import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

export interface AppSettings {
  filters: {
    minSalaryLpa: number;
    requireRemote: boolean;
    targetTechStack: string[];
    targetRoles: string[];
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
}

const DEFAULT_SETTINGS: AppSettings = {
  filters: {
    minSalaryLpa: 10,
    requireRemote: true,
    targetTechStack: ['NestJS', 'React', 'TypeScript', 'Node.js', 'AWS'],
    targetRoles: ['Full Stack Engineer', 'AI Full Stack Engineer', 'Backend Engineer', 'Software Engineer'],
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
};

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
        this.logger.log('settings.json not found — creating with defaults');
        this.persist(DEFAULT_SETTINGS);
        return { ...DEFAULT_SETTINGS };
      }
      const raw = fs.readFileSync(this.settingsPath, 'utf-8');
      return JSON.parse(raw) as AppSettings;
    } catch (err: any) {
      this.logger.error(`Failed to read settings: ${err.message}`);
      return { ...DEFAULT_SETTINGS };
    }
  }

  private persist(settings: AppSettings): void {
    fs.writeFileSync(this.settingsPath, JSON.stringify(settings, null, 2), 'utf-8');
  }

  getSettings(): AppSettings {
    const settings = this.read();
    const masked = {
      ...settings,
      sessions: { ...settings.sessions },
    };
    if (masked.sessions.linkedinCookie && masked.sessions.linkedinCookie.length > 20) {
      masked.sessions.linkedinCookie = masked.sessions.linkedinCookie.substring(0, 20) + '...';
    }
    if (masked.sessions.githubToken && masked.sessions.githubToken.length > 10) {
      masked.sessions.githubToken = masked.sessions.githubToken.substring(0, 10) + '...';
    }
    return masked;
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const current = this.read();
    const merged: AppSettings = {
      filters: { ...current.filters, ...(partial.filters ?? {}) },
      sessions: { ...current.sessions, ...(partial.sessions ?? {}) },
      notifications: { ...current.notifications, ...(partial.notifications ?? {}) },
      autoApply: { ...current.autoApply, ...(partial.autoApply ?? {}) },
    };
    this.persist(merged);
    return this.getSettings();
  }

  resetSettings(): AppSettings {
    this.persist({ ...DEFAULT_SETTINGS });
    return this.getSettings();
  }

  // Used by other services to read raw (unmasked) settings
  getRaw(): AppSettings {
    return this.read();
  }
}
