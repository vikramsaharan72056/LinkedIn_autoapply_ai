import { Page } from 'playwright';
import { BaseApplyStrategy, ApplyResult } from './base-apply.strategy';
import { Application } from '../../../database/entities/application.entity';
import { Profile } from '../../../database/entities/profile.entity';

export class LinkedInEasyApplyStrategy extends BaseApplyStrategy {
  async apply(
    page: Page,
    application: Application,
    profile: Profile,
    sessionCookie: string
  ): Promise<ApplyResult> {
    try {
      // Add authentication cookie
      await page.context().addCookies([
        {
          name: 'li_at',
          value: sessionCookie,
          domain: '.linkedin.com',
          path: '/',
        },
      ]);

      await page.goto(application.job.applyUrl || application.job.url, {
        waitUntil: 'domcontentloaded',
      });

      // Click Easy Apply button
      const clickedEasyApply = await this.safeClick(
        page,
        'button.jobs-apply-button[aria-label*="Easy Apply"]'
      );
      if (!clickedEasyApply) {
        return { success: false, error: 'Easy Apply button not found' };
      }

      // Handle form wizard iterations
      let hasNextButton = true;
      let iterations = 0;
      
      while (hasNextButton && iterations < 15) {
        iterations++;
        // Wait for modal transition to finish
        await page.waitForTimeout(1000);

        // 1. Fill basic input fields based on questions
        const labelElements = await page.$$('label');
        for (const label of labelElements) {
          const text = await label.innerText();
          const inputId = await label.getAttribute('for');
          if (inputId) {
            // Find matched answer from Claude's generated QA
            const matchedQA = application.screeningQA?.find(
              (qa) => text.toLowerCase().includes(qa.question.toLowerCase())
            );
            if (matchedQA) {
              await this.safeFill(page, `#${inputId}`, matchedQA.answer);
            }
          }
        }

        // 2. Check for next/submit button
        const submitBtn = await page.$('button[aria-label="Submit application"]');
        if (submitBtn) {
          await submitBtn.click();
          hasNextButton = false;
          break;
        }

        const nextBtn = await page.$('button[aria-label="Continue to next step"]');
        if (nextBtn) {
          await nextBtn.click();
        } else {
          // Check for review buttons
          const reviewBtn = await page.$('button[aria-label="Review your application"]');
          if (reviewBtn) {
            await reviewBtn.click();
          } else {
             // In case we're stuck
             break;
          }
        }
      }

      await page.waitForTimeout(2000);
      return { success: true, message: 'Successfully applied via LinkedIn Easy Apply' };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }
}
