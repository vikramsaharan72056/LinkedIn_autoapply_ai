import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  Application,
  ApplicationStatus,
} from '../../database/entities/application.entity';
import { JobPlatform } from '../../database/entities/job.entity';
import { EasyApplyService } from '../easy-apply/easy-apply.service';
import { SettingsService } from '../settings/settings.service';

export interface ApplicationFilters {
  platform?: JobPlatform;
  status?: ApplicationStatus;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
}

@Injectable()
export class ApplicationsService {
  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    private readonly easyApply: EasyApplyService,
    private readonly settingsService: SettingsService,
  ) {}

  async findAll(filters: ApplicationFilters = {}) {
    const {
      platform,
      status,
      dateFrom,
      dateTo,
      page = 1,
      limit = 20,
    } = filters;

    const qb = this.applicationRepo
      .createQueryBuilder('app')
      .leftJoinAndSelect('app.job', 'job')
      .orderBy('app.createdAt', 'DESC');

    if (platform) {
      qb.andWhere('job.platform = :platform', { platform });
    }
    if (status) {
      qb.andWhere('app.status = :status', { status });
    }
    if (dateFrom) {
      qb.andWhere('app.appliedAt >= :dateFrom', {
        dateFrom: new Date(dateFrom),
      });
    }
    if (dateTo) {
      qb.andWhere('app.appliedAt <= :dateTo', { dateTo: new Date(dateTo) });
    }

    const total = await qb.getCount();
    const data = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getMany();

    return { data, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async findOne(id: string) {
    const app = await this.applicationRepo.findOne({
      where: { id },
      relations: ['job'],
    });
    if (!app) throw new NotFoundException(`Application ${id} not found`);
    return app;
  }

  /**
   * The owner looked at the tailored resume (PDF) and approved it for submission; `false` withdraws the approval.
   * Verifying is the go-ahead: the application starts right away (or as soon as the engine is free), so no
   * second click on Apply is needed. The response says what happened.
   */
  async verifyResume(id: string, verified: boolean) {
    const app = await this.findOne(id);
    app.resumeVerifiedAt = verified ? new Date() : null;
    const saved = await this.applicationRepo.save(app);
    let autoApply: { started: boolean; queued: boolean; position?: number; reason?: string } = { started: false, queued: false };
    if (verified) {
      const job = app.job;
      const eligible = [ApplicationStatus.ASSESSED, ApplicationStatus.FAILED].includes(app.status);
      if (!job) autoApply.reason = 'no job attached';
      else if (job.alreadyApplied || app.status === ApplicationStatus.APPLIED) autoApply.reason = 'already applied';
      else if (job.isClosed) autoApply.reason = 'the posting is closed';
      else if (!job.isEasyApply) autoApply.reason = 'not an Easy Apply job; apply on the company site';
      else if (!eligible) autoApply.reason = `the application is ${app.status}`;
      else if (!app.resumePath) autoApply.reason = 'no tailored resume PDF yet';
      else {
        const a = this.settingsService.getRaw().autopilot;
        autoApply = { ...this.easyApply.applySoon(app.id, { autoSubmit: true, allowLowConfidence: !!a?.allowLowConfidenceAnswers }) };
      }
    }
    return { ...saved, autoApply };
  }

  async updateStatus(id: string, status: ApplicationStatus, notes?: string) {
    const app = await this.findOne(id);
    app.status = status;
    if (notes) app.notes = notes;
    // A manual "applied" (the owner submitted in the app) counts like an engine submission: stamp the time once.
    if (status === ApplicationStatus.APPLIED && !app.appliedAt) app.appliedAt = new Date();
    if (
      status !== ApplicationStatus.PENDING_REVIEW &&
      status !== ApplicationStatus.APPLIED
    ) {
      app.responseAt = new Date();
    }
    return this.applicationRepo.save(app);
  }

  async getDashboardStats() {
    const total = await this.applicationRepo.count();
    const byStatus = await this.applicationRepo
      .createQueryBuilder('app')
      .select('app.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('app.status')
      .getRawMany();

    const byPlatform = await this.applicationRepo
      .createQueryBuilder('app')
      .leftJoin('app.job', 'job')
      .select('job.platform', 'platform')
      .addSelect('COUNT(*)', 'count')
      .groupBy('job.platform')
      .getRawMany();

    const last30Days = await this.applicationRepo
      .createQueryBuilder('app')
      .where('app.appliedAt >= :date', {
        date: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
      })
      .getCount();

    // Employer responses (set from the mailbox by the responses module) over applications actually sent.
    const sent = await this.applicationRepo.createQueryBuilder('app').where('app.appliedAt IS NOT NULL').getCount();
    const responded = await this.applicationRepo.createQueryBuilder('app').where('app.appliedAt IS NOT NULL AND app.responseAt IS NOT NULL').getCount();
    const responseRate = sent > 0 ? (responded / sent) * 100 : 0;

    return {
      total,
      last30Days,
      responseRate: Math.round(responseRate),
      byStatus: Object.fromEntries(
        byStatus.map((s) => [s.status, parseInt(s.count)]),
      ),
      byPlatform: Object.fromEntries(
        byPlatform.map((p) => [p.platform, parseInt(p.count)]),
      ),
    };
  }

  async getRecentApplications(limit = 5) {
    return this.applicationRepo.find({
      relations: ['job'],
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async getAnalytics() {
    // Weekly applications for last 8 weeks
    const weeklyApplications: { week: string; count: number }[] = [];
    const now = new Date();
    for (let i = 7; i >= 0; i--) {
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - i * 7);
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 7);

      const count = await this.applicationRepo
        .createQueryBuilder('app')
        .where('app.appliedAt >= :start AND app.appliedAt < :end', {
          start: weekStart,
          end: weekEnd,
        })
        .getCount();

      const label = weekStart.toISOString().split('T')[0];
      weeklyApplications.push({ week: label, count });
    }

    // Top 10 companies
    const topCompaniesRaw = await this.applicationRepo
      .createQueryBuilder('app')
      .leftJoin('app.job', 'job')
      .select('job.company', 'company')
      .addSelect('COUNT(*)', 'count')
      .groupBy('job.company')
      .orderBy('count', 'DESC')
      .limit(10)
      .getRawMany();

    const topCompanies = topCompaniesRaw.map((r) => ({
      company: r.company as string,
      count: parseInt(r.count, 10),
    }));

    // Success rate: applications that reached interview or offer stage
    const total = await this.applicationRepo.count();
    const successfulStatuses = [
      ApplicationStatus.INTERVIEW_SCHEDULED,
      ApplicationStatus.INTERVIEW_DONE,
      ApplicationStatus.OFFER,
    ];
    let successCount = 0;
    for (const s of successfulStatuses) {
      successCount += await this.applicationRepo.count({
        where: { status: s },
      });
    }
    const successRate =
      total > 0 ? Math.round((successCount / total) * 100) : 0;

    // Average response time in days (appliedAt → responseAt)
    const withResponse = await this.applicationRepo
      .createQueryBuilder('app')
      .where('app.responseAt IS NOT NULL')
      .select(['app.appliedAt', 'app.responseAt'])
      .getMany();

    let avgResponseTime = 0;
    if (withResponse.length > 0) {
      const totalDays = withResponse.reduce((sum, a) => {
        const diff =
          (new Date(a.responseAt).getTime() - new Date(a.appliedAt).getTime()) /
          (1000 * 60 * 60 * 24);
        return sum + diff;
      }, 0);
      avgResponseTime = Math.round(totalDays / withResponse.length);
    }

    // Platform success (applications vs responses per platform)
    const platformRows = await this.applicationRepo
      .createQueryBuilder('app')
      .leftJoin('app.job', 'job')
      .select('job.platform', 'platform')
      .addSelect('COUNT(*)', 'applications')
      .addSelect(
        `SUM(CASE WHEN app.responseAt IS NOT NULL THEN 1 ELSE 0 END)`,
        'responses',
      )
      .groupBy('job.platform')
      .getRawMany();

    const platformSuccess = platformRows.map((r) => ({
      platform: r.platform as string,
      applications: parseInt(r.applications, 10),
      responses: parseInt(r.responses, 10),
    }));

    return {
      weeklyApplications,
      topCompanies,
      successRate,
      avgResponseTime,
      platformSuccess,
    };
  }
}
