/**
 * Which part of AutoApply this process runs. One codebase, separate processes:
 *  - all       one process with everything (the original `npm run start:dev`)
 *  - linkedin  the core (database, assessment, applications, outreach, sessions, autopilot, board API) plus the
 *              LinkedIn engines; talks to the Hirist worker over HTTP and proxies /hirist/* to it
 *  - hirist    the Hirist worker only (its own Chrome over CDP, scan + apply); relays its socket events to the core
 * Each role is restarted only by changes to its own compiled files (backend/scripts/role-runner.mjs), so editing
 * Hirist code never interrupts a LinkedIn application and vice versa. Shared code restarts both.
 */
export type AppRole = 'all' | 'linkedin' | 'hirist';

const requested = (process.env.AUTOAPPLY_ROLE || 'all').toLowerCase();
export const APP_ROLE: AppRole = requested === 'linkedin' || requested === 'hirist' ? requested : 'all';

/** Where the LinkedIn/core process finds the Hirist worker (role linkedin). */
export const HIRIST_URL = (process.env.HIRIST_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
/** Where the Hirist worker finds the core (role hirist): socket events are relayed there so the board sees them. */
export const CORE_URL = (process.env.AUTOAPPLY_CORE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

export const roleRuns = (part: 'linkedin' | 'hirist'): boolean => APP_ROLE === 'all' || APP_ROLE === part;
