import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job, FilterResult } from '../../database/entities/job.entity';

@Injectable()
export class JobFilterService {
  private readonly logger = new Logger(JobFilterService.name);

  private readonly minSalaryLpa: number;
  private readonly requireRemote: boolean;
  private readonly targetTechStack: string[];
  private readonly targetRoles: string[];

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
  ) {
    this.minSalaryLpa = this.configService.get<number>('MIN_SALARY_LPA', 10);
    this.requireRemote =
      this.configService.get<string>('REQUIRE_REMOTE', 'true') === 'true';
    this.targetTechStack = (
      this.configService.get<string>('TARGET_TECH_STACK', '') || ''
    )
      .split(',')
      .map((s) => s.trim().toLowerCase());
    this.targetRoles = (
      this.configService.get<string>('TARGET_ROLES', '') || ''
    )
      .split(',')
      .map((s) => s.trim().toLowerCase());
  }

  async filterJob(
    job: Job,
  ): Promise<{ passed: boolean; result: FilterResult; reason: string }> {
    // Remote filter
    if (this.requireRemote && !job.isRemote) {
      const reason = 'Job does not appear to be remote';
      await this.jobRepo.update(job.id, {
        filterResult: FilterResult.FAILED_REMOTE,
        filterReason: reason,
      });
      return { passed: false, result: FilterResult.FAILED_REMOTE, reason };
    }

    // Salary filter
    if (job.salaryRaw) {
      const parsedSalary = this.parseSalaryLpa(job.salaryRaw);
      if (parsedSalary !== null && parsedSalary < this.minSalaryLpa) {
        const reason = `Salary ${parsedSalary} LPA is below minimum ${this.minSalaryLpa} LPA`;
        await this.jobRepo.update(job.id, {
          filterResult: FilterResult.FAILED_SALARY,
          filterReason: reason,
          salaryParsedLpa: parsedSalary,
        });
        return { passed: false, result: FilterResult.FAILED_SALARY, reason };
      }
      if (parsedSalary !== null) {
        await this.jobRepo.update(job.id, { salaryParsedLpa: parsedSalary });
      }
    }

    // Tech stack filter
    const jdLower = (job.jdText || '').toLowerCase();
    const titleLower = (job.title || '').toLowerCase();
    const fullText = jdLower + ' ' + titleLower;

    const matchedTech = this.targetTechStack.filter((tech) =>
      fullText.includes(tech.toLowerCase()),
    );

    if (matchedTech.length === 0) {
      const reason = 'No matching tech stack found in job description';
      await this.jobRepo.update(job.id, {
        filterResult: FilterResult.FAILED_TECH_STACK,
        filterReason: reason,
      });
      return { passed: false, result: FilterResult.FAILED_TECH_STACK, reason };
    }

    // Role filter
    const roleMatch = this.targetRoles.some((role) =>
      titleLower.includes(role.toLowerCase()),
    );

    if (!roleMatch) {
      // Soft check: does the JD mention our roles?
      const jdRoleMatch = this.targetRoles.some((role) =>
        jdLower.includes(role.toLowerCase()),
      );
      if (!jdRoleMatch) {
        const reason = `Role "${job.title}" does not match target roles`;
        await this.jobRepo.update(job.id, {
          filterResult: FilterResult.FAILED_ROLE,
          filterReason: reason,
        });
        return { passed: false, result: FilterResult.FAILED_ROLE, reason };
      }
    }

    await this.jobRepo.update(job.id, { filterResult: FilterResult.PASSED });
    this.logger.log(`✅ Job passed filters: ${job.title} at ${job.company}`);
    return {
      passed: true,
      result: FilterResult.PASSED,
      reason: `Matched tech: ${matchedTech.join(', ')}`,
    };
  }

  parseSalaryLpa(salaryStr: string): number | null {
    if (!salaryStr) return null;
    const lower = salaryStr.toLowerCase().replace(/,/g, '');

    // Examples: "₹10-15 LPA", "10L-15L", "10 lakhs", "800K INR", "₹12,00,000"
    const lpaMatch = lower.match(
      /(\d+(?:\.\d+)?)\s*(?:to|-)\s*(\d+(?:\.\d+)?)\s*lpa/,
    );
    if (lpaMatch) return parseFloat(lpaMatch[1]); // Use lower bound

    const singleLpa = lower.match(/(\d+(?:\.\d+)?)\s*lpa/);
    if (singleLpa) return parseFloat(singleLpa[1]);

    const lakhMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:l|lakh)/);
    if (lakhMatch) return parseFloat(lakhMatch[1]);

    // INR per annum (e.g. "12,00,000")
    const inrMatch = lower.match(/(?:₹|inr|rs)?\s*(\d+)/);
    if (inrMatch) {
      const val = parseInt(inrMatch[1]);
      if (val > 100000) return val / 100000; // Convert to LPA
    }

    return null;
  }
}
