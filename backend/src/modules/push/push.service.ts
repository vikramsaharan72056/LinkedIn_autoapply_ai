import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export type PushKind = 'fcm' | 'expo';

export interface PushDevice {
  token: string;
  platform: string;
  /** fcm = Firebase device token from the standalone APK; expo = Expo push token (development builds). */
  kind: PushKind;
  registeredAt: string;
  lastSentAt?: string;
  lastError?: string;
}

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** Android channel on the phone: 'autoapply' (normal) or 'attention' (alarm sound, long vibration). */
  channelId?: 'autoapply' | 'attention';
  /** Same tag replaces the previous notification instead of stacking (used for alert repeats). */
  tag?: string;
}

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/**
 * Phones running the AutoApply app register here; owner alerts are then delivered to them.
 *
 * Two transports:
 *  - Firebase Cloud Messaging (HTTP v1) for the standalone APK, which works with the app closed. Needs the
 *    owner's Firebase service-account key at backend/data/firebase-service-account.json (or the path in
 *    FIREBASE_SERVICE_ACCOUNT) and the matching google-services.json baked into the APK; see android/README.md.
 *  - Expo's push service for Expo development builds (Expo push tokens).
 * Silent when no device is registered or no transport is configured; the app still raises the alarm
 * locally from the socket event while it is open.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'push-devices.json');
  private readonly serviceAccountPath = path.resolve(process.cwd(), process.env.FIREBASE_SERVICE_ACCOUNT || path.join('data', 'firebase-service-account.json'));
  private devices: PushDevice[] | null = null;
  private accessToken: { value: string; expiresAt: number } | null = null;

  // ------------------------------------------------------------------ devices

  private load(): PushDevice[] {
    if (this.devices) return this.devices;
    try {
      const raw = fs.existsSync(this.storePath) ? (JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as PushDevice[]) : [];
      this.devices = raw.map((d) => ({ ...d, kind: d.kind || PushService.kindOf(d.token) }));
    } catch {
      this.devices = [];
    }
    return this.devices;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.devices || [], null, 2));
  }

  static kindOf(token: string): PushKind {
    return /^Expo(nent)?PushToken\[/.test(token) ? 'expo' : 'fcm';
  }

  list(): PushDevice[] {
    return this.load();
  }

  register(token: string, platform = 'android', kind?: PushKind): PushDevice {
    const all = this.load();
    let d = all.find((x) => x.token === token);
    if (!d) {
      d = { token, platform, kind: kind || PushService.kindOf(token), registeredAt: new Date().toISOString() };
      all.push(d);
      this.logger.log(`Push device registered (${platform}, ${d.kind}); ${all.length} device(s)`);
    }
    this.save();
    return d;
  }

  remove(token: string): void {
    this.devices = this.load().filter((x) => x.token !== token);
    this.save();
  }

  // ------------------------------------------------------------------ status

  private serviceAccount(): ServiceAccount | null {
    try {
      if (!fs.existsSync(this.serviceAccountPath)) return null;
      const sa = JSON.parse(fs.readFileSync(this.serviceAccountPath, 'utf8')) as ServiceAccount;
      return sa.project_id && sa.client_email && sa.private_key ? sa : null;
    } catch {
      return null;
    }
  }

  status(): { fcmConfigured: boolean; projectId: string | null; serviceAccountPath: string; devices: PushDevice[] } {
    const sa = this.serviceAccount();
    return { fcmConfigured: !!sa, projectId: sa?.project_id || null, serviceAccountPath: this.serviceAccountPath, devices: this.load() };
  }

  // ------------------------------------------------------------------ sending

  /** Send to every registered device; failures are recorded per device and never thrown. */
  async send(title: string, body: string, data: Record<string, unknown> = {}, opts: Omit<PushMessage, 'title' | 'body' | 'data'> = {}): Promise<{ sent: number; skipped?: string }> {
    const msg: PushMessage = { title, body: body.slice(0, 240), data, channelId: opts.channelId || 'autoapply', tag: opts.tag };
    const all = this.load();
    if (!all.length) return { sent: 0, skipped: 'no phone registered' };
    const fcm = all.filter((d) => d.kind === 'fcm');
    const expo = all.filter((d) => d.kind === 'expo');
    let sent = 0;
    let skipped: string | undefined;
    if (fcm.length) {
      const sa = this.serviceAccount();
      if (sa) sent += await this.sendFcm(sa, fcm, msg);
      else skipped = `Firebase not configured (${this.serviceAccountPath} missing); the phone only alarms while the app is open`;
    }
    if (expo.length) sent += await this.sendExpo(expo, msg);
    this.save();
    return { sent, skipped };
  }

  private async sendFcm(sa: ServiceAccount, devices: PushDevice[], msg: PushMessage): Promise<number> {
    let token: string;
    try {
      token = await this.googleAccessToken(sa);
    } catch (err: any) {
      this.logger.warn(`FCM auth failed: ${String(err.message).slice(0, 160)}`);
      devices.forEach((d) => (d.lastError = `auth: ${String(err.message).slice(0, 120)}`));
      return 0;
    }
    // Data-only message: the app's notification service renders it on the requested channel in the
    // foreground and in the background alike (a "notification" block would bypass the channel when closed).
    const data: Record<string, string> = {
      title: msg.title,
      message: msg.body,
      body: JSON.stringify({ ...(msg.data || {}), channelId: msg.channelId }),
      channelId: msg.channelId || 'autoapply',
      vibrate: 'true',
      autoDismiss: 'true',
    };
    if (msg.tag) data.tag = msg.tag;
    let ok = 0;
    for (const d of devices) {
      try {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: d.token, data, android: { priority: 'HIGH', ttl: '600s' } } }),
        });
        d.lastSentAt = new Date().toISOString();
        if (res.ok) {
          d.lastError = undefined;
          ok++;
        } else {
          const text = await res.text().catch(() => '');
          d.lastError = `${res.status} ${text.slice(0, 140)}`;
          if (res.status === 404 || /UNREGISTERED|NOT_FOUND/.test(text)) this.remove(d.token);
        }
      } catch (err: any) {
        d.lastError = String(err.message).slice(0, 160);
      }
    }
    return ok;
  }

  /** OAuth2 access token for the FCM API from the service account (RS256 JWT bearer grant), cached until expiry. */
  private async googleAccessToken(sa: ServiceAccount): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) return this.accessToken.value;
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString(),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) throw new Error(`${res.status} ${json.error_description || json.error || 'no access token'}`);
    this.accessToken = { value: json.access_token, expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000 };
    return this.accessToken.value;
  }

  private async sendExpo(devices: PushDevice[], msg: PushMessage): Promise<number> {
    const messages = devices.map((d) => ({ to: d.token, title: msg.title, body: msg.body, data: msg.data, sound: 'default', channelId: msg.channelId, priority: 'high' }));
    try {
      const res = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(messages) });
      const json: any = await res.json().catch(() => ({}));
      const tickets: any[] = json?.data || [];
      devices.forEach((d, i) => {
        const t = tickets[i];
        d.lastSentAt = new Date().toISOString();
        d.lastError = t && t.status === 'error' ? `${t.message || ''} ${t.details?.error || ''}`.trim().slice(0, 160) : undefined;
        if (t?.details?.error === 'DeviceNotRegistered') this.remove(d.token);
      });
      return tickets.filter((t) => t?.status === 'ok').length;
    } catch (err: any) {
      this.logger.warn(`Expo push failed: ${String(err.message).slice(0, 120)}`);
      return 0;
    }
  }
}
