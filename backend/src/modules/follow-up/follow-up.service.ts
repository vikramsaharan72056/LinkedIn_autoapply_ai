import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  Application,
  ApplicationStatus,
} from '../../database/entities/application.entity';
import {
  FollowUp,
  FollowUpStatus,
} from '../../database/entities/follow-up.entity';

export interface FollowUpFilters {
  status?: FollowUpStatus;
  page?: number;
  limit?: number;
}

@Injectable()
export class FollowUpService {
  private readonly logger = new Logger(FollowUpService.name);

  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    @InjectRepository(FollowUp)
    private readonly followUpRepo: Repository<FollowUp>,
  ) {}

  async findAll(filters: FollowUpFilters = {}) {
    const { status, page = 1, limit = 20 } = filters;

    const qb = this.followUpRepo
      .createQueryBuilder('fu')
      .leftJoinAndSelect('fu.application', 'application')
      .leftJoinAndSelect('application.job', 'job')
      .orderBy('fu.scheduledAt', 'DESC');

    if (status) {
      qb.andWhere('fu.status = :status', { status });
    }

    const total = await qb.getCount();
    const data = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getMany();

    return { data, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async findPending() {
    return this.followUpRepo
      .createQueryBuilder('fu')
      .leftJoinAndSelect('fu.application', 'application')
      .leftJoinAndSelect('application.job', 'job')
      .where('fu.status = :status', { status: FollowUpStatus.PENDING })
      .orderBy('fu.scheduledAt', 'ASC')
      .getMany();
  }

  async updateStatus(id: string, status: FollowUpStatus): Promise<FollowUp> {
    const followUp = await this.followUpRepo.findOne({ where: { id } });
    if (!followUp) throw new NotFoundException(`FollowUp ${id} not found`);

    followUp.status = status;
    if (status === FollowUpStatus.SENT && !followUp.sentAt) {
      followUp.sentAt = new Date();
    }
    return this.followUpRepo.save(followUp);
  }

  async getStats() {
    const rows = await this.followUpRepo
      .createQueryBuilder('fu')
      .select('fu.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('fu.status')
      .getRawMany();

    const counts: Record<string, number> = {};
    for (const r of rows) {
      counts[r.status] = parseInt(r.count, 10);
    }

    return {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      pending: counts[FollowUpStatus.PENDING] ?? 0,
      sent: counts[FollowUpStatus.SENT] ?? 0,
      failed: counts[FollowUpStatus.FAILED] ?? 0,
      skipped: counts[FollowUpStatus.SKIPPED] ?? 0,
    };
  }

  @Cron(CronExpression.EVERY_DAY_AT_10AM)
  async scheduleFollowUps() {
    this.logger.log('Running scheduled follow-up check');

    // Find applications that were applied 7+ days ago with no response
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const pendingApplications = await this.applicationRepo.find({
      where: {
        status: ApplicationStatus.APPLIED,
        appliedAt: LessThan(sevenDaysAgo),
        followUpSent: false,
      },
      relations: ['job'],
    });

    // No model is involved here (owner rule: Claude Desktop only, never the Anthropic API): the draft
    // is a plain template, saved as PENDING for review on the board's Follow-ups page. Nothing is sent
    // and nothing is marked sent by this job; the owner's status change does that.
    let drafted = 0;
    for (const app of pendingApplications) {
      try {
        const existing = await this.followUpRepo.count({ where: { applicationId: app.id } });
        if (existing > 0) continue;
        const applied = app.appliedAt ? app.appliedAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' }) : 'recently';
        const message =
          `Hi,\n\nI applied for the ${app.job.title} role at ${app.job.company} on ${applied} and wanted to follow up. ` +
          `I'm very interested in the position and would welcome the chance to discuss how my experience fits the team. ` +
          `Happy to share anything else that would help.\n\nThank you for your time.\nVikram Singh`;
        await this.followUpRepo.save(
          this.followUpRepo.create({
            applicationId: app.id,
            scheduledAt: new Date(),
            message,
            status: FollowUpStatus.PENDING,
          }),
        );
        drafted++;
      } catch (err: any) {
        this.logger.error(
          `Failed to process follow-up for application ${app.id}: ${err.message}`,
        );
      }
    }
    if (drafted) this.logger.log(`${drafted} follow-up draft(s) ready for review on the board (Follow-ups page)`);
  }
}
