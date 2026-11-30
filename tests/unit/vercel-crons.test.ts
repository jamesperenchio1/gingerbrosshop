import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Vercel config guard.
 *
 * The project is on the Hobby plan, which allows **two** cron jobs and only
 * once per day. A third entry — or any half-hourly schedule such as a
 * `*` + `/30` expression — is rejected while Vercel validates the config, so *every* deployment fails
 * at build time with "Hobby accounts are limited to daily cron jobs". That is
 * exactly what happened when payment reconciliation was added as a half-hourly
 * cron: the whole site stopped deploying while local checks stayed green.
 *
 * This test makes the constraint explicit and cheap to catch before pushing.
 */
const config = JSON.parse(
  readFileSync(join(process.cwd(), 'vercel.json'), 'utf8'),
) as { crons?: Array<{ path: string; schedule: string }> };

describe('vercel.json crons', () => {
  const crons = config.crons ?? [];

  it('stays within the Hobby plan limit of two jobs', () => {
    expect(crons.length).toBeLessThanOrEqual(2);
  });

  it('runs each job at most once a day (fixed minute and hour)', () => {
    for (const cron of crons) {
      const fields = cron.schedule.trim().split(/\s+/);
      expect(fields, `${cron.path} must be a 5-field cron expression`).toHaveLength(5);
      const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
      // `*` or `*/n` or a list in minute/hour would run more than once a day.
      expect(minute, `${cron.path} minute`).toMatch(/^\d+$/);
      expect(hour, `${cron.path} hour`).toMatch(/^\d+$/);
      expect(dayOfMonth, `${cron.path} day of month`).toBe('*');
      expect(month, `${cron.path} month`).toBe('*');
      expect(dayOfWeek, `${cron.path} day of week`).toBe('*');
    }
  });
});
