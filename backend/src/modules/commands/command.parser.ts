import { ActionSpec, ParsedCommand } from './command.types';

/**
 * The catalog of things the owner can ask for. Every entry maps to a handler in CommandService.
 * 'outward' actions (anything that reaches another person or changes the public profile) are never
 * executed without the owner's confirmation on the board.
 */
export const ACTIONS: ActionSpec[] = [
  { id: 'help', title: 'Help', description: 'List what the command bar understands.', risk: 'safe', examples: ['help', 'what can you do'], params: {} },
  { id: 'status', title: 'Status', description: 'Where everything stands: session, autopilot, applications today, drafts waiting, post, alerts.', risk: 'safe', examples: ['status', 'where are we'], params: {} },
  { id: 'alerts.ack', title: 'Acknowledge alerts', description: 'Silence the spoken alert ("I\'m here").', risk: 'safe', examples: ["I'm here", 'stop the alarm'], params: {} },
  { id: 'session.start', title: 'Start a session', description: 'Run the whole pipeline now: email, notifications, saved jobs, hiring contacts, connection checks, searches, autopilot.', risk: 'safe', examples: ['start a session', 'run the session now'], params: {} },
  { id: 'session.stop', title: 'Stop the session', description: 'End the running session.', risk: 'safe', examples: ['stop the session'], params: {} },
  { id: 'drain.start', title: 'Finish everything', description: 'Drive every job on the boards to applied or dropped and keep going until the lists are empty: drop what cannot be applied, queue the rest for Claude Desktop, apply what you have verified, and ask you for the Desktop prompt and resume checks. LinkedIn, Hirist and Job Search run side by side.', risk: 'safe', examples: ['finish everything', 'empty the lists', 'process all the jobs', 'finish the hirist jobs'], params: { lanes: 'linkedin | hirist | jobsearch | all (default all)', dailyApplyCap: 'raise the daily apply cap for this run, e.g. "cap 30"' } },
  { id: 'drain.stop', title: 'Stop finishing', description: 'Stop the Finish everything run, for one board or all.', risk: 'safe', examples: ['stop finishing', 'stop the drain'], params: { lanes: 'linkedin | hirist | jobsearch | all' } },
  { id: 'autopilot.run', title: 'Run an autopilot cycle', description: 'Assess what is new and apply to what is ready, once.', risk: 'safe', examples: ['run a cycle', 'run autopilot now'], params: {} },
  { id: 'autopilot.stop', title: 'Stop autopilot', description: 'Stop the running cycle (and switch autopilot off when asked).', risk: 'safe', examples: ['stop autopilot', 'turn off autopilot'], params: { disable: 'true to switch it off as well' } },
  { id: 'autopilot.enable', title: 'Autopilot on/off', description: 'Switch the unattended autopilot on or off.', risk: 'safe', examples: ['turn on autopilot', 'disable autopilot'], params: { enabled: 'true/false' } },
  { id: 'scan.jobs', title: 'Scan the open job list', description: 'Read the job list open in the LinkedIn app and save new Easy Apply jobs.', risk: 'safe', examples: ['scan the job list', 'scan jobs, top 30'], params: { maxJobs: 'how many to read (default 25)' } },
  { id: 'scan.hiring', title: 'Scan hiring contacts', description: 'My Network > people who are hiring: import the jobs behind their banners.', risk: 'safe', examples: ['scan hiring contacts'], params: { maxProfiles: 'profiles to visit (default 25)' } },
  { id: 'scan.notifications', title: 'Scan notifications', description: 'Windows toasts plus the Notifications page; import the jobs they point to.', risk: 'safe', examples: ['check notifications'], params: {} },
  { id: 'scan.saved', title: 'Scan saved jobs', description: "Your LinkedIn Saved jobs and In Progress drafts (the app's Job tracker): import them and queue the Easy Apply ones for assessment.", risk: 'safe', examples: ['scan my saved jobs', 'process the saved jobs', 'apply to my saved jobs'], params: { maxJobs: 'how many new ones to import (default 25)' } },
  { id: 'scan.email', title: 'Check email alerts', description: 'Read new LinkedIn job-alert emails and import one job per alert.', risk: 'safe', examples: ['check my email', 'scan email alerts'], params: {} },
  { id: 'scan.feed', title: 'Scan the feed', description: 'Hiring posts in your LinkedIn home feed: import the jobs they link to and keep the others as leads (author, email, link) on the Apply page.', risk: 'safe', examples: ['scan the feed', 'check the feed for jobs'], params: { maxPosts: 'posts to read (default 60)' } },
  { id: 'scan.all', title: 'Scan everything', description: 'Email, notifications, saved jobs, the feed and hiring contacts in one go (no applying).', risk: 'safe', examples: ['scan everything', 'find new jobs'], params: {} },
  { id: 'jobs.list', title: 'List jobs', description: 'Show the jobs in the database, best first, with an optional score floor.', risk: 'safe', examples: ['show jobs above 70', 'list the top 10 jobs'], params: { minScore: 'score floor', limit: 'how many (default 10)', assessed: 'true = only assessed ones' } },
  { id: 'assess.queue', title: 'Queue for assessment', description: 'Queue unassessed jobs for Claude Desktop (you then run the assessment prompt there). Say "first" to put them at the top of the queue.', risk: 'safe', examples: ['assess the new jobs', 'queue 5 jobs for claude', 'assess ProductSquads first'], params: { minPreScore: 'pre-score floor', limit: 'how many', company: 'only this company', first: 'true = top of the Claude Desktop queue' } },
  { id: 'apply.jobs', title: 'Apply', description: 'Submit Easy Apply for assessed jobs above a score, best first, within the daily cap. Unknown questions pop up on the board.', risk: 'safe', examples: ['apply to jobs above 60', 'apply to the top 3', 'apply to GROWLOC'], params: { minScore: 'score floor (default: autopilot threshold)', limit: 'how many (default 5)', company: 'only this company' } },
  { id: 'apply.stop', title: 'Stop applying', description: 'Abort the in-flight Easy Apply run and any queued command applications.', risk: 'safe', examples: ['stop applying'], params: {} },
  { id: 'settings.threshold', title: 'Set the apply threshold', description: 'Change the minimum assessment score autopilot applies at.', risk: 'safe', examples: ['set the threshold to 65', 'minimum score 50'], params: { minScoreToApply: 'new floor' } },
  { id: 'outreach.prepare', title: 'Prepare HR messages', description: 'Find the HR contact and draft the message for applied jobs that have none yet (never sends).', risk: 'safe', examples: ['prepare HR messages', 'find the HR contact for Actualize'], params: { company: 'only this company', limit: 'how many (default 5)' } },
  { id: 'outreach.check_connections', title: 'Check connection requests', description: 'Visit pending contacts and record who accepted (sends nothing).', risk: 'safe', examples: ['check my connection requests', 'who accepted'], params: {} },
  { id: 'outreach.send', title: 'Send an HR message', description: 'Deliver the drafted message to the contact through the LinkedIn app. Needs your confirmation.', risk: 'outward', examples: ['send the HR message to Quik Hire', 'message Yogananda'], params: { company: 'company of the job', contact: 'contact name' } },
  { id: 'outreach.connect', title: 'Send a connection request', description: 'Connect with the HR contact (always without a note). Needs your confirmation.', risk: 'outward', examples: ['connect with Vaishnavi', 'send a connection request to Actualize without a note'], params: { company: 'company', contact: 'contact name', withNote: 'false to skip the note' } },
  { id: 'post.status', title: "Today's post", description: "Whether today's LinkedIn post is written, scored and published.", risk: 'safe', examples: ["today's post status"], params: {} },
  { id: 'post.approve', title: 'Publish today\'s post', description: "Publish today's drafted post with its image. Needs your confirmation.", risk: 'outward', examples: ["publish today's post", 'approve the post'], params: {} },
  { id: 'post.skip', title: "Skip today's post", description: 'Mark today\'s post as skipped.', risk: 'safe', examples: ['skip the post today'], params: {} },
  { id: 'profile.apply', title: 'Update the LinkedIn profile', description: 'Apply a section of the saved profile plan (headline, about, positions). Needs your confirmation.', risk: 'outward', examples: ['update my headline', 'update my about section', 'update my profile'], params: { section: 'headline | about | positions | all' } },
];

export const actionById = (id: string): ActionSpec | undefined => ACTIONS.find((a) => a.id === id);

const num = (s: string, re: RegExp): number | undefined => {
  const m = s.match(re);
  return m ? parseInt(m[1], 10) : undefined;
};

/** The longest known name mentioned in the text (company or contact); 4+ letter first words count too. */
export function matchEntity(text: string, names: string[]): string | undefined {
  let best: string | undefined;
  for (const name of names) {
    const n = name.toLowerCase().trim();
    if (!n) continue;
    const first = n.split(/\s+/)[0];
    const hit = text.includes(n) || (first.length >= 4 && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
    if (hit && (!best || n.length > best.length)) best = name;
  }
  return best;
}

/**
 * Rule-based intent parser: no model, no network. Returns the action, its parameters and a confidence.
 * Context = known company and contact names so "apply to GROWLOC" and "message Yogananda" resolve.
 */
export function parseCommand(raw: string, ctx: { companies: string[]; contacts: string[] }): ParsedCommand {
  const t = raw.toLowerCase().replace(/[“”"'`]/g, '').replace(/\s+/g, ' ').trim();
  const has = (...words: string[]) => words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(t));
  const minScore = num(t, /\b(?:above|over|more than|at least|>=|≥|scor(?:e|ing)(?: of| above| over)?|rated)\s*(\d{1,3})\b/) ?? num(t, /\b(\d{1,3})\s*(?:\+|or more|and above|plus|or higher)\b/);
  const limit = num(t, /\b(?:top|first|best|max(?:imum)?|up to|only|next)\s*(\d{1,3})\b/) ?? num(t, /\b(\d{1,3})\s*(?:jobs?|applications?|profiles?|contacts?|messages?|of them)\b/);
  const company = matchEntity(t, ctx.companies);
  const contact = matchEntity(t, ctx.contacts);
  const who = { ...(company ? { company } : {}), ...(contact ? { contact } : {}) };
  /** Which Finish everything lanes a sentence names (default: all three). */
  const lanesIn = (s: string): string[] | 'all' => {
    const out: string[] = [];
    if (/\bhirist\b/.test(s)) out.push('hirist');
    if (/\blinked ?in\b/.test(s)) out.push('linkedin');
    if (/\bjob ?search\b/.test(s)) out.push('jobsearch');
    return out.length ? out : 'all';
  };
  const done = (actionId: string, params: Record<string, any>, confidence: number, explanation: string): ParsedCommand => ({ actionId, params, confidence, explanation });

  if (/^(help|\?|what can you do|commands?|examples?)$/.test(t)) return done('help', {}, 1, 'Show what I understand');
  if (/\b(status|where are we|what('?s| is) (happening|going on)|summary|how are things)\b/.test(t) && !/\bpost\b/.test(t)) return done('status', {}, 0.9, 'Report where everything stands');
  if (/\b(i'?m here|i am here|acknowledge|ack|stop the alarm|silence|quiet)\b/.test(t)) return done('alerts.ack', {}, 0.9, 'Silence the alert');

  if (has('stop', 'halt', 'cancel', 'abort', 'pause')) {
    if (has('drain', 'finishing', 'emptying', 'draining') || /\bfinish everything\b/.test(t)) return done('drain.stop', { lanes: lanesIn(t) }, 0.9, 'Stop the Finish everything run');
    if (has('session')) return done('session.stop', {}, 0.9, 'Stop the running session');
    if (has('apply', 'applying', 'application', 'applications')) return done('apply.stop', {}, 0.9, 'Stop applying');
    if (has('everything', 'all')) return done('apply.stop', { everything: true }, 0.8, 'Stop applying, the cycle and the session');
    return done('autopilot.stop', { disable: has('off', 'disable') }, 0.8, 'Stop the autopilot cycle');
  }
  if (/\b(turn|switch) (on|off) (the )?autopilot\b|\b(enable|disable) (the )?autopilot\b|\bautopilot (on|off)\b/.test(t)) {
    const on = /\b(on|enable)\b/.test(t) && !/\boff\b/.test(t);
    return done('autopilot.enable', { enabled: on }, 0.95, on ? 'Switch autopilot on' : 'Switch autopilot off');
  }
  if (/\b(run|start|trigger|do) (a |one |the |an )?(autopilot )?cycle\b|\brun (the )?autopilot\b|\bautopilot now\b/.test(t)) return done('autopilot.run', {}, 0.9, 'Run one autopilot cycle now');
  if (/\b(start|run|begin|kick off) (a |the )?session\b|\bsession now\b/.test(t)) return done('session.start', {}, 0.9, 'Start a session now');

  if (/\bthreshold\b|\bmin(imum)? score\b/.test(t)) {
    const n = num(t, /(\d{1,3})/);
    if (n !== undefined) return done('settings.threshold', { minScoreToApply: n }, 0.9, `Set the apply threshold to ${n}`);
  }

  if (/\b(check|verify|refresh|who)\b.*\b(connection|connections|accepted|pending requests?)\b|\baccepted\b/.test(t)) return done('outreach.check_connections', {}, 0.85, 'Check pending connection requests');
  if (/\b(connect|connection request|invite|invitation)\b/.test(t)) {
    if (!company && !contact) return done('outreach.connect', {}, 0.4, 'Send a connection request, but to whom? Name the company or the contact');
    return done('outreach.connect', { ...who, withNote: false }, 0.9, `Send a connection request to ${contact || company}`);
  }
  if (/\b(send|deliver|fire)\b.*\b(message|hr|outreach|note|draft)\b|\bmessage\b.*\b(to|hr)\b|^message\b/.test(t)) {
    if (!company && !contact) return done('outreach.send', {}, 0.4, 'Send an HR message, but to whom? Name the company or the contact');
    return done('outreach.send', who, 0.9, `Send the HR message to ${contact || company}`);
  }
  if (/\b(prepare|draft|write|find|look for|search)\b.*\b(hr|contact|contacts|message|messages|outreach|recruiter)\b/.test(t)) return done('outreach.prepare', { ...who, limit }, 0.85, company ? `Find the HR contact for ${company}` : 'Prepare HR messages for applied jobs without one');

  if (/\bpost\b/.test(t)) {
    if (/\b(publish|approve|post it|go ahead|send)\b/.test(t)) return done('post.approve', {}, 0.9, "Publish today's post");
    if (/\bskip\b/.test(t)) return done('post.skip', {}, 0.9, "Skip today's post");
    return done('post.status', {}, 0.8, "Today's post status");
  }
  if (/\b(update|edit|change|apply|push)\b.*\b(profile|headline|about|experience|positions?)\b/.test(t)) {
    const section = /\bheadline\b/.test(t) ? 'headline' : /\babout\b/.test(t) ? 'about' : /\b(experience|positions?)\b/.test(t) ? 'positions' : 'all';
    return done('profile.apply', { section }, 0.85, `Update the LinkedIn profile: ${section}`);
  }

  // The owner's Saved jobs / In Progress drafts in the LinkedIn app (listing the database is jobs.list below).
  if (/\bsaved jobs?\b|\bjob tracker\b|\bjobs? (?:that )?(?:i|i'?ve|i have) saved\b|\bin[- ]progress\b/.test(t)) {
    if (/\b(show|list|display|which|what)\b/.test(t) && !/\b(scan|import|process|fetch|read|check|apply|queue)\b/.test(t)) return done('jobs.list', { minScore, limit, assessed: /\bassessed\b/.test(t) }, 0.8, 'List saved jobs');
    return done('scan.saved', { maxJobs: limit }, 0.9, 'Import the LinkedIn saved jobs and queue them for assessment');
  }

  // "assess the new jobs" is a queue request, not a scan: assess/queue/evaluate verbs skip the scan block.
  // "Finish everything": every job to applied or dropped, lists emptied, lanes side by side.
  if (
    (/\bfinish everything\b|\bdrain\b/.test(t) || /\b(finish|empty|clear|complete|process)\b.*\b(everything|all( the| my)? jobs|the lists?|lists?|backlog|the queue|all of (them|it)|all|jobs|boards?)\b/.test(t)) &&
    !/\bpost\b|\bprofile\b|\bsession\b|\bemail\b/.test(t)
  ) {
    const cap = num(t, /\bcap(?: to| of| at)? (\d{1,3})\b/) ?? num(t, /\b(\d{1,3}) (?:a|per) day\b/);
    const lanes = lanesIn(t);
    return done('drain.start', { lanes, ...(cap !== undefined ? { dailyApplyCap: cap } : {}) }, 0.9, `Finish everything${lanes === 'all' ? '' : ` for ${lanes.join(' and ')}`}: drop or apply every job until the lists are empty${cap !== undefined ? `, daily cap ${cap}` : ''}`);
  }

  if (!/\b(assess|queue|evaluate)\b/.test(t) && (/\b(scan|read|check|look at|import|fetch|find)\b/.test(t) || /\b(hiring contacts|notifications?|e-?mails?|inbox|new jobs)\b/.test(t))) {
    if (/\b(everything|all sources|all|new jobs)\b/.test(t) && !/\bjob list\b/.test(t)) return done('scan.all', {}, 0.85, 'Scan email, notifications, saved jobs, the feed and hiring contacts');
    if (/\bfeed\b|\btimeline\b|\bhome ?page\b/.test(t)) return done('scan.feed', { maxPosts: limit }, 0.9, 'Scan the home feed for hiring posts');
    if (/\bhiring\b|\bpeople who are hiring\b|\bnetwork\b/.test(t)) return done('scan.hiring', { maxProfiles: limit }, 0.9, 'Scan hiring contacts');
    if (/\bnotifications?\b|\btoasts?\b/.test(t)) return done('scan.notifications', {}, 0.9, 'Scan notifications');
    if (/\be-?mails?\b|\binbox\b|\bmail\b|\balerts?\b/.test(t)) return done('scan.email', {}, 0.9, 'Check email alerts');
    if (/\b(job list|jobs?|list|page|search)\b/.test(t)) return done('scan.jobs', { maxJobs: limit }, 0.85, 'Scan the job list open in the app');
  }

  if (/\b(assess|queue|evaluate|rate|score)\b/.test(t) && !/\bapply\b/.test(t)) {
    const first = /\bfirst\b|\bpriorit(?:y|ise|ize)\b|\btop of the (?:queue|list)\b/.test(t);
    return done('assess.queue', { minPreScore: minScore, limit, company, first }, 0.85, `${company ? `Queue ${company} for Claude Desktop` : 'Queue new jobs for Claude Desktop'}${first ? ', at the top of the queue' : ''}`);
  }
  if (/\b(show|list|which|what|display|give me)\b.*\bjobs?\b/.test(t) || /^jobs?\b/.test(t)) return done('jobs.list', { minScore, limit, assessed: /\bassessed\b/.test(t) }, 0.85, 'List saved jobs');
  if (/\bapply\b|\bsubmit\b/.test(t)) return done('apply.jobs', { minScore, limit, company }, 0.85, company ? `Apply to ${company}` : `Apply to assessed jobs${minScore !== undefined ? ` above ${minScore}` : ''}${limit ? `, up to ${limit}` : ''}`);

  // Nothing matched: suggest the closest actions by word overlap with the examples.
  const words = new Set(t.split(' ').filter((w) => w.length > 2));
  const scored = ACTIONS.map((a) => ({ a, score: a.examples.concat(a.title).join(' ').toLowerCase().split(/\W+/).filter((w) => words.has(w)).length })).filter((x) => x.score > 0).sort((p, q) => q.score - p.score).slice(0, 3);
  return { actionId: null, params: {}, confidence: 0, explanation: 'I did not understand that', suggestions: (scored.length ? scored.map((x) => x.a.examples[0]) : ['status', 'apply to jobs above 60', 'scan everything']) };
}
