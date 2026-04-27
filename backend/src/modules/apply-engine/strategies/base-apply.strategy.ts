import { Page } from 'playwright';
import { Application } from '../../../database/entities/application.entity';
import { Profile } from '../../../database/entities/profile.entity';

export interface ApplyResult {
  success: boolean;
  message?: string;
  error?: string;
}

export abstract class BaseApplyStrategy {
  abstract apply(
    page: Page,
    application: Application,
    profile: Profile,
    sessionCookie: string
  ): Promise<ApplyResult>;

  protected async safeClick(page: Page, selector: string, timeout = 5000) {
    try {
      await page.waitForSelector(selector, { state: 'visible', timeout });
      await page.click(selector);
      return true;
    } catch {
      return false;
    }
  }

  protected async safeFill(page: Page, selector: string, value: string, timeout = 5000) {
    try {
      await page.waitForSelector(selector, { state: 'visible', timeout });
      await page.fill(selector, value);
      return true;
    } catch {
      return false;
    }
  }
}
