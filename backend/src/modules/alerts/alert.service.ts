import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { PushService } from '../push/push.service';

export type AlertKind = 'session_start' | 'session_end' | 'question' | 'desktop_needed' | 'post_ready' | 'employer_reply' | 'linkedin_login' | 'info' | 'test' | 'briefing';

export interface ActiveAlert {
  id: string;
  kind: AlertKind;
  text: string;
  raisedAt: string;
  /** How many times it has been spoken so far. */
  spoken: number;
  /** Max times to speak before giving up (repeats stop as soon as the user acknowledges). */
  maxSpeak: number;
  intervalSec: number;
}

/**
 * Owner alerts that are hard to miss while at the PC:
 *  - an attention chime followed by the message spoken aloud (Windows text-to-speech),
 *    repeated on an interval until acknowledged on the board;
 *  - a Windows "reminder" toast that stays on screen and loops its sound until dismissed;
 *  - a red banner on the Apply page with an "I'm here" button (acknowledges everything);
 *  - or, with settings.alerts.target = phone, the same repeats as an alarm notification in the Android app
 *    (locally from the socket event while the app is open; through Firebase push when configured).
 */
@Injectable()
export class AlertService {
  private readonly logger = new Logger(AlertService.name);
  private readonly active = new Map<string, ActiveAlert>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private lastAckAt: Date | null = null;

  constructor(
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
    private readonly push: PushService,
  ) {}

  status() {
    return { active: Array.from(this.active.values()), lastAckAt: this.lastAckAt, quiet: this.inQuietHours() };
  }

  /** Raise an alert. Repeats (speech) continue until `ack()` or `clear()`; the toast is shown once. */
  raise(kind: AlertKind, text: string, opts: { repeat?: number; intervalSec?: number; speak?: boolean; toast?: boolean } = {}): ActiveAlert {
    const cfg = this.settingsService.getRaw().alerts;
    // One live alert per kind; a new one replaces the old.
    this.clear(kind);
    const alert: ActiveAlert = {
      id: `${kind}-${Date.now().toString(36)}`,
      kind,
      text,
      raisedAt: new Date().toISOString(),
      spoken: 0,
      maxSpeak: Math.max(1, opts.repeat ?? cfg.repeat ?? 3),
      intervalSec: Math.max(10, opts.intervalSec ?? cfg.intervalSec ?? 40),
    };
    this.active.set(kind, alert);
    this.logger.warn(`ALERT [${kind}] ${text}`);
    this.eventsGateway.server?.emit('alert:raised', alert);
    this.eventsGateway.server?.emit('hunt:status', { stage: `alert_${kind}`, status: text, timestamp: new Date().toLocaleTimeString() });

    const quiet = this.inQuietHours();
    // Where the alarm goes: settings.alerts.target = pc (speech + toast), phone (alarm notification in the
    // app, pushed through Firebase when configured) or both. The board banner is shown in every case.
    const target = cfg.target || 'pc';
    const onPc = target !== 'phone';
    const onPhone = target !== 'pc';
    if (onPc && (opts.toast ?? cfg.toast) && !quiet) this.toast(text).catch(() => undefined);
    this.repeatLoop(alert, { speak: onPc && (opts.speak ?? cfg.speak) && !quiet, phone: onPhone && !quiet });
    return alert;
  }

  /** The owner pressed "I'm here": stop every repeat. */
  ack(): { cleared: number } {
    const n = this.active.size;
    for (const kind of Array.from(this.active.keys())) this.clear(kind as AlertKind, false);
    this.lastAckAt = new Date();
    this.eventsGateway.server?.emit('alert:cleared', { all: true });
    return { cleared: n };
  }

  clear(kind: AlertKind, emit = true): void {
    const t = this.timers.get(kind);
    if (t) clearTimeout(t);
    this.timers.delete(kind);
    if (this.active.delete(kind) && emit) this.eventsGateway.server?.emit('alert:cleared', { kind });
  }

  // ------------------------------------------------------------------ channels

  /**
   * One repeat schedule for both channels: speech on the PC and/or an alarm notification on the phone
   * (each repeat replaces the previous notification through its tag). Stops at ack/clear.
   */
  private repeatLoop(alert: ActiveAlert, via: { speak: boolean; phone: boolean }): void {
    if (!via.speak && !via.phone) return;
    const run = () => {
      const current = this.active.get(alert.kind);
      if (!current || current.id !== alert.id) return;
      current.spoken++;
      const text = current.spoken === 1 ? current.text : `Reminder. ${current.text}`;
      if (via.speak) this.speak(text).catch((err) => this.logger.warn(`Speech failed: ${err.message}`));
      if (via.phone) this.push.send('AutoApply needs you', text, { kind: current.kind, alertId: current.id }, { channelId: 'attention', tag: `alert-${current.kind}` }).catch(() => undefined);
      if (current.spoken < current.maxSpeak) {
        this.timers.set(alert.kind, setTimeout(run, current.intervalSec * 1000));
      } else if (current.kind === 'test' || current.kind === 'session_end' || current.kind === 'info') {
        // One-off announcements leave the banner on their own; the others stay until "I'm here".
        this.timers.set(alert.kind, setTimeout(() => this.clear(alert.kind), 60_000));
      }
    };
    run();
  }

  /** Chime + spoken text through Windows SAPI (System.Speech). */
  speak(text: string): Promise<void> {
    const voice = (this.settingsService.getRaw().alerts.voice || '').replace(/'/g, "''");
    const safe = text.replace(/'/g, "''").slice(0, 600);
    const script = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.Volume = 100
$s.Rate = 0
try { if ('${voice}') { $s.SelectVoice('${voice}') } } catch {}
foreach ($f in 880, 1175, 1480) { [console]::beep($f, 220) }
Start-Sleep -Milliseconds 150
$s.Speak('${safe}')
`;
    return this.runPowerShell(script, 60000);
  }

  /** Windows toast in the "reminder" scenario: stays on screen with a looping alarm sound until dismissed. */
  toast(text: string): Promise<void> {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const script = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = @"
<toast scenario="reminder" launch="autoapply">
  <visual><binding template="ToastGeneric"><text>AutoApply needs you</text><text>${esc(text).slice(0, 300)}</text></binding></visual>
  <audio src="ms-winsoundevent:Notification.Looping.Alarm2" loop="true"/>
  <actions><action content="I'm here" arguments="dismiss" activationType="system"/></actions>
</toast>
"@
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$toast = New-Object Windows.UI.Notifications.ToastNotification $doc
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)
`;
    return this.runPowerShell(script, 20000);
  }

  private runPowerShell(script: string, timeoutMs: number): Promise<void> {
    // Voice and toasts are Windows-only; on the Ubuntu server alerts go to the phone and the board banner.
    if (process.platform !== 'win32') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr?.on('data', (d) => (stderr += d.toString()));
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('PowerShell timed out'));
      }, timeoutMs);
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`exit ${code}: ${stderr.trim().slice(0, 200)}`));
      });
    });
  }

  inQuietHours(): boolean {
    const s = this.settingsService.getRaw().schedule;
    if (!s || s.quietHoursStart === s.quietHoursEnd) return false;
    const h = new Date().getHours();
    return s.quietHoursStart < s.quietHoursEnd ? h >= s.quietHoursStart && h < s.quietHoursEnd : h >= s.quietHoursStart || h < s.quietHoursEnd;
  }
}
