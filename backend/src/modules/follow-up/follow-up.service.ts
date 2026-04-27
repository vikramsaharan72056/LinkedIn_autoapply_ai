import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { FollowUp, FollowUpStatus } from '../../database/entities/follow-up.entity';
import { AiService } from '../ai/ai.service';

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
    private readonly aiService: AiService,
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

    for (const app of pendingApplications) {
      try {
        // Here we could optionally lookup the hiring manager
        // For now, we'll generate the generic follow-up message
        const message = await this.aiService.generateFollowUpMessage(
          'Candidate', // Could pull from Profile
          app.job.company,
          app.job.title,
          app.appliedAt.toLocaleDateString(),
          app.coverLetter?.substring(0, 100) || '',
        );

        const followUp = this.followUpRepo.create({
          applicationId: app.id,
          scheduledAt: new Date(),
          message,
          status: FollowUpStatus.PENDING,
        });

        await this.followUpRepo.save(followUp);

        // In reality, this would use a Playwright strategy to message on LinkedIn
        followUp.status = FollowUpStatus.SENT;
        followUp.sentAt = new Date();
        await this.followUpRepo.save(followUp);

        app.followUpSent = true;
        app.followUpSentAt = new Date();
        await this.applicationRepo.save(app);

        this.logger.log(`Follow-up generated and marked sent for ${app.job.company}`);
      } catch (err: any) {
        this.logger.error(`Failed to process follow-up for application ${app.id}: ${err.message}`);
      }
    }
  }
}
