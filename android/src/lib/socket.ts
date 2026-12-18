import { io, Socket } from 'socket.io-client';
import { queryClient, keys } from './query';
import { loadConnection } from './storage';
import type { ActiveAlert, PendingQuestion, ScreeningAnswer } from './api';

export interface LogLine {
  stage: string;
  status: string;
  timestamp: string;
}

export interface ConfirmPayload {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  screenshotUrl: string;
  answers: ScreeningAnswer[];
  resumePdf: string;
}

type Listener<T> = (payload: T) => void;

/**
 * One socket.io connection for the whole app, mirroring the board's Apply and Dashboard pages:
 * query invalidation for data events, and typed listeners for the interactive ones.
 */
class LiveSocket {
  private socket: Socket | null = null;
  private logListeners = new Set<Listener<LogLine>>();
  private questionListeners = new Set<Listener<PendingQuestion | null>>();
  private confirmListeners = new Set<Listener<ConfirmPayload | null>>();
  private statusListeners = new Set<Listener<{ connected: boolean }>>();
  private alertListeners = new Set<Listener<ActiveAlert | null>>();
  readonly log: LogLine[] = [];

  async connect(): Promise<void> {
    const { url, token } = await loadConnection();
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    // The token travels in the query string: the backend's guard reads it there for the socket handshake.
    const s = io(url, { transports: ['websocket', 'polling'], query: token ? { token } : undefined, reconnectionDelayMax: 10_000 });
    this.socket = s;
    const inv = (...k: readonly (readonly unknown[])[]) => () => k.forEach((key) => queryClient.invalidateQueries({ queryKey: key as unknown[] }));
    s.on('connect', () => this.statusListeners.forEach((l) => l({ connected: true })));
    s.on('disconnect', () => this.statusListeners.forEach((l) => l({ connected: false })));
    s.on('hunt:status', (d: LogLine) => {
      this.log.unshift(d);
      if (this.log.length > 200) this.log.pop();
      this.logListeners.forEach((l) => l(d));
    });
    s.on('jobs:scanned', inv(keys.jobs));
    s.on('assessment:received', inv(keys.jobs, ['app-for-job'], keys.autopilot));
    s.on('apply:confirm_required', (d: ConfirmPayload) => this.confirmListeners.forEach((l) => l(d)));
    s.on('apply:question_required', (d: PendingQuestion) => this.questionListeners.forEach((l) => l(d)));
    s.on('apply:question_answered', () => this.questionListeners.forEach((l) => l(null)));
    s.on('apply:status', inv(keys.applyState, keys.jobs, ['app-for-job']));
    s.on('post:update', inv(keys.postToday));
    s.on('alert:raised', (a: ActiveAlert) => {
      inv(keys.alerts)();
      this.alertListeners.forEach((l) => l(a));
    });
    s.on('alert:cleared', () => {
      inv(keys.alerts)();
      this.alertListeners.forEach((l) => l(null));
    });
    s.on('session:update', inv(keys.session, keys.autopilot, keys.jobs));
    s.on('email:alerts', inv(keys.emailStatus, keys.emailAlerts, keys.jobs));
    s.on('command:update', inv(keys.commands));
    s.on('outreach:update', inv(keys.outreach));
    s.on('application:update', inv(keys.stats, keys.recent, keys.applications));
    s.on('job:processed', inv(keys.stats, keys.recent, keys.applications, keys.jobs));
  }

  get connected(): boolean {
    return !!this.socket?.connected;
  }

  onLog(l: Listener<LogLine>): () => void {
    this.logListeners.add(l);
    return () => this.logListeners.delete(l);
  }
  onQuestion(l: Listener<PendingQuestion | null>): () => void {
    this.questionListeners.add(l);
    return () => this.questionListeners.delete(l);
  }
  onConfirm(l: Listener<ConfirmPayload | null>): () => void {
    this.confirmListeners.add(l);
    return () => this.confirmListeners.delete(l);
  }
  onStatus(l: Listener<{ connected: boolean }>): () => void {
    this.statusListeners.add(l);
    return () => this.statusListeners.delete(l);
  }
  /** Owner alert raised (payload) or cleared / acknowledged (null). */
  onAlert(l: Listener<ActiveAlert | null>): () => void {
    this.alertListeners.add(l);
    return () => this.alertListeners.delete(l);
  }
}

export const live = new LiveSocket();
