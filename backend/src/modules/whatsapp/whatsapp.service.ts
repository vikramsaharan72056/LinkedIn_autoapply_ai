import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  WAMessage,
  WAMessageKey,
  downloadMediaMessage,
  extractMessageContent,
  fetchLatestBaileysVersion,
  isJidGroup,
  jidNormalizedUser,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { EventsGateway } from '../../gateways/events.gateway';
import { HIRING_RE } from '../linkedin/linkedin-feed.service';

export type WhatsAppState = 'not_linked' | 'connecting' | 'qr' | 'connected' | 'logged_out';

export interface WhatsAppChat {
  jid: string;
  name: string;
  isGroup: boolean;
  /** Unix seconds of the newest message seen (any chat, content not kept unless selected). */
  lastAt: number;
  /** Key of the newest message seen: anchor for asking the phone for older history when the chat gets selected. */
  lastKey?: WAMessageKey;
}

export interface WhatsAppMessage {
  id: string;
  chatJid: string;
  sender: string;
  fromMe: boolean;
  at: number;
  text: string;
  /** Hiring phrases found in the text (same rules as the LinkedIn feed reader). */
  hiring: string[];
  links: string[];
}

/** A job the owner shared to his own "Message yourself" chat (owner rule 2026-12-28): a screenshot and/or a job link. */
export interface SelfShare {
  id: string;
  at: number;
  text: string;
  image: Buffer | null;
}

const MAX_PER_CHAT = 1000;
const BUFFER_PER_CHAT = 200;
/** Older history is asked from the phone 50 messages at a time, at most this many rounds per chat per process run. */
const HISTORY_ROUNDS = 8;
const HISTORY_PAGE = 50;

/** Baileys wants a pino-like logger; keep its chatter out of the backend log except warnings and errors. */
const quietLogger = (log: Logger): any => {
  // Baileys logs (obj, msg): keep the error inside obj, otherwise only the bare summary line reaches the log.
  const line = (o: any, m?: string) => {
    if (typeof o === 'string') return o;
    const err = o?.err || o?.error || (o instanceof Error ? o : null);
    const detail = err ? `${err.message || err}${err.stack ? ` | ${String(err.stack).split('\n').slice(1, 4).join(' | ')}` : ''}` : JSON.stringify(o).slice(0, 300);
    return m ? `${m}: ${detail}` : detail;
  };
  const l: any = {
    level: 'warn',
    child: () => l,
    trace: () => undefined,
    debug: () => undefined,
    info: () => undefined,
    warn: (o: any, m?: string) => log.warn(line(o, m)),
    error: (o: any, m?: string) => log.error(line(o, m)),
    fatal: (o: any, m?: string) => log.error(line(o, m)),
  };
  return l;
};

/**
 * Read-only WhatsApp: the owner's own account linked as a device (QR scan, like WhatsApp Web). Messages are kept
 * only for the chats the owner selects. Nothing is ever sent: no messages, no read receipts (blue ticks), no
 * presence (markOnlineOnConnect off, so the phone keeps its notifications).
 */
@Injectable()
export class WhatsAppService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppService.name);
  private readonly dataDir = path.resolve(process.cwd(), 'data');
  private readonly authDir = path.join(this.dataDir, 'whatsapp-auth');
  private readonly configPath = path.join(this.dataDir, 'whatsapp.json');
  private readonly chatsPath = path.join(this.dataDir, 'whatsapp-chats.json');
  private readonly messagesPath = path.join(this.dataDir, 'whatsapp-messages.json');

  private sock: ReturnType<typeof makeWASocket> | null = null;
  private state: WhatsAppState = 'not_linked';
  private qrDataUrl: string | null = null;
  private me: string | null = null;
  private lastError: string | null = null;
  private retries = 0;
  private stopping = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;

  private selected = new Set<string>();
  private chats: Record<string, WhatsAppChat> = {};
  private messages: Record<string, WhatsAppMessage[]> = {};
  /** Recent messages of chats that are NOT selected, in memory only (never written): lets a chat selected right after linking show its history. */
  private buffer: Record<string, WhatsAppMessage[]> = {};
  private contactNames: Record<string, string> = {};
  /** History requests per selected chat in this run, and when the last one went out (one in flight at a time). */
  private historyRounds: Record<string, number> = {};
  private historyAskedAt: Record<string, number> = {};
  private listeners: ((msgs: WhatsAppMessage[]) => void)[] = [];
  private selfListeners: ((s: SelfShare) => void)[] = [];

  constructor(private readonly eventsGateway: EventsGateway) {}

  onModuleInit() {
    this.selected = new Set<string>(this.readJson(this.configPath, { selected: [] as string[] }).selected || []);
    this.chats = this.readJson(this.chatsPath, {});
    this.messages = this.readJson(this.messagesPath, {});
    if (fs.existsSync(path.join(this.authDir, 'creds.json'))) this.connect().catch((e) => this.logger.warn(`WhatsApp start failed: ${e.message}`));
  }

  async onModuleDestroy() {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.flush();
    try {
      this.sock?.end(undefined);
    } catch {
      /* closing anyway */
    }
  }

  status() {
    const stored = Object.values(this.messages).reduce((n, l) => n + l.length, 0);
    return {
      state: this.state,
      qr: this.state === 'qr' ? this.qrDataUrl : null,
      me: this.me,
      error: this.lastError,
      chats: Object.keys(this.chats).length,
      selected: this.selected.size,
      storedMessages: stored,
    };
  }

  /** Start (or resume) the linked-device session; a new link shows a QR code in status(). */
  async connect(): Promise<ReturnType<WhatsAppService['status']>> {
    if (this.sock && (this.state === 'connected' || this.state === 'connecting' || this.state === 'qr')) return this.status();
    this.stopping = false;
    this.setState('connecting');
    fs.mkdirSync(this.authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const version = await Promise.race([
      fetchLatestBaileysVersion().then((v) => v.version).catch(() => undefined),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 5000)),
    ]);
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: quietLogger(this.logger),
      // Baileys 7: a "Desktop" identity together with syncFullHistory is refused at registration (428 Connection
      // Terminated); a Chrome identity can still ask for the full history.
      browser: Browsers.windows('Chrome'),
      markOnlineOnConnect: false,
      // The phone sends a chat's existing messages only while a device is being linked: ask for the whole archive then
      // (content is still kept only for selected chats), and take every batch, including fetchMessageHistory answers.
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
      printQRInTerminal: false,
      generateHighQualityLinkPreview: false,
      getMessage: async () => undefined,
    });
    this.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (u) => this.onConnection(sock, u).catch((e) => this.logger.warn(`WhatsApp connection update: ${e.message}`)));
    sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
      for (const c of contacts || []) this.noteContact(c);
      for (const c of chats || []) this.noteChat(c.id, (c as any).name, Number((c as any).conversationTimestamp || 0));
      const fresh: WhatsAppMessage[] = [];
      for (const m of messages || []) {
        const got = this.ingest(m);
        if (got) fresh.push(got);
      }
      this.scheduleSave();
      this.announce(fresh);
      // An answer to a history request: keep walking back while the phone has more.
      for (const jid of new Set(fresh.map((m) => m.chatJid))) {
        this.historyAskedAt[jid] = 0;
        this.backfill(jid);
      }
    });
    sock.ev.on('contacts.upsert', (cs) => cs.forEach((c) => this.noteContact(c)));
    sock.ev.on('contacts.update', (cs) => cs.forEach((c) => this.noteContact(c as any)));
    sock.ev.on('chats.upsert', (cs) => {
      cs.forEach((c) => this.noteChat(c.id, (c as any).name, Number((c as any).conversationTimestamp || 0)));
      this.scheduleSave();
    });
    sock.ev.on('chats.update', (cs) => cs.forEach((c) => c.id && this.noteChat(c.id, (c as any).name, Number((c as any).conversationTimestamp || 0))));
    sock.ev.on('groups.update', (gs) => gs.forEach((g) => g.id && g.subject && this.noteChat(g.id, g.subject, 0)));
    sock.ev.on('messages.upsert', ({ messages }) => {
      const fresh: WhatsAppMessage[] = [];
      for (const m of messages) {
        this.checkSelfShare(m).catch((e) => this.logger.warn(`WhatsApp self-share: ${e.message}`));
        const got = this.ingest(m);
        if (got) fresh.push(got);
      }
      this.scheduleSave();
      this.announce(fresh);
      // The first live message of a selected chat is an anchor for asking the phone for what came before it.
      for (const jid of new Set(fresh.map((m) => m.chatJid))) this.backfill(jid);
    });
    return this.status();
  }

  /** Unlink this device from the owner's WhatsApp and forget the session (stored messages are kept until cleared). */
  async logout() {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      await this.sock?.logout();
    } catch {
      this.sock?.end(undefined);
    }
    this.sock = null;
    fs.rmSync(this.authDir, { recursive: true, force: true });
    this.me = null;
    this.setState('not_linked');
    return this.status();
  }

  listChats(q = '') {
    const needle = q.trim().toLowerCase();
    return Object.values(this.chats)
      .filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.jid.includes(needle))
      .sort((a, b) => Number(this.selected.has(b.jid)) - Number(this.selected.has(a.jid)) || b.lastAt - a.lastAt)
      .slice(0, 300)
      .map(({ lastKey, ...c }) => {
        const stored = this.messages[c.jid] || [];
        // A preview of the newest message only for selected chats: nothing of the others is kept.
        const last = stored[stored.length - 1];
        return { ...c, selected: this.selected.has(c.jid), stored: stored.length, last: last ? { text: last.text.slice(0, 120), sender: last.sender, at: last.at } : null };
      });
  }

  /** Select or unselect a chat. Selecting keeps what is buffered and asks the phone for older history; unselecting deletes its stored messages. */
  async select(jid: string, on: boolean) {
    const chat = this.chats[jid];
    if (on) {
      this.selected.add(jid);
      const kept = this.messages[jid] || [];
      const add = this.buffer[jid] || [];
      this.messages[jid] = this.merge(kept, add);
      delete this.buffer[jid];
      this.announce(add.filter((m) => !kept.some((k) => k.id === m.id)));
      if (chat) this.backfill(jid);
    } else {
      this.selected.delete(jid);
      delete this.messages[jid];
    }
    this.writeJson(this.configPath, { selected: Array.from(this.selected) });
    this.scheduleSave();
    return { jid, selected: on, stored: (this.messages[jid] || []).length };
  }

  /** Called with every screenshot or job link the owner sends to his own chat (live only, never history). */
  onSelfShare(fn: (s: SelfShare) => void) {
    this.selfListeners.push(fn);
  }

  /** Called with every message newly stored for a selected chat (live, history, or kept from the buffer). */
  onMessages(fn: (msgs: WhatsAppMessage[]) => void) {
    this.listeners.push(fn);
  }

  /** Every stored message of the selected chats (oldest first), for consumers that rebuild from scratch. */
  storedMessages(): WhatsAppMessage[] {
    return Array.from(this.selected).flatMap((j) => this.messages[j] || []);
  }

  chatName(jid: string) {
    return this.chats[jid]?.name || jid;
  }

  listMessages(opts: { jid?: string; hiringOnly?: boolean; q?: string; limit?: number } = {}) {
    const jids = opts.jid ? [opts.jid] : Array.from(this.selected);
    const needle = (opts.q || '').trim().toLowerCase();
    const all = jids
      .flatMap((j) => this.messages[j] || [])
      .filter((m) => (!opts.hiringOnly || m.hiring.length > 0) && (!needle || m.text.toLowerCase().includes(needle)))
      .sort((a, b) => b.at - a.at)
      .slice(0, Math.min(opts.limit || 200, 1000));
    return all.map((m) => ({ ...m, chatName: this.chats[m.chatJid]?.name || m.chatJid }));
  }

  // ---------------------------------------------------------------- internals

  private async onConnection(sock: ReturnType<typeof makeWASocket>, u: any) {
    if (sock !== this.sock) return;
    if (u.qr) {
      this.qrDataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 280 });
      this.setState('qr');
    }
    if (u.connection === 'open') {
      this.retries = 0;
      this.lastError = null;
      this.me = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
      this.setState('connected');
      this.logger.log(`WhatsApp linked (read-only) as ${this.me}`);
      setTimeout(() => this.selected.forEach((jid) => this.backfill(jid)), 5000);
      sock
        .groupFetchAllParticipating()
        .then((groups) => {
          Object.values(groups).forEach((g) => this.noteChat(g.id, g.subject, 0));
          this.scheduleSave();
        })
        .catch(() => undefined);
    }
    if (u.connection === 'close') {
      const code = (u.lastDisconnect?.error as any)?.output?.statusCode;
      this.sock = null;
      if (this.stopping) return;
      if (code === DisconnectReason.loggedOut) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        this.me = null;
        this.lastError = 'Unlinked from the phone (WhatsApp > Linked devices). Link again to keep reading.';
        this.setState('logged_out');
        return;
      }
      // Never paired (the QR codes ran out unscanned): stop instead of showing fresh QR codes forever.
      if (!sock.authState.creds.me && code !== DisconnectReason.restartRequired) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        this.lastError = 'The QR code expired before it was scanned. Press Link to get a new one.';
        this.setState('not_linked');
        return;
      }
      this.lastError = String(u.lastDisconnect?.error?.message || `closed (${code})`).slice(0, 200);
      // 515 = restart required right after pairing: reconnect at once; anything else backs off up to 5 min.
      const delay = code === DisconnectReason.restartRequired ? 500 : Math.min(300000, 5000 * 2 ** this.retries++);
      this.setState('connecting');
      this.reconnectTimer = setTimeout(() => this.connect().catch((e) => this.logger.warn(`WhatsApp reconnect failed: ${e.message}`)), delay);
    }
  }

  private setState(s: WhatsAppState) {
    this.state = s;
    if (s !== 'qr') this.qrDataUrl = null;
    this.eventsGateway.server?.emit('whatsapp:update', this.status());
  }

  private noteContact(c: { id?: string; name?: string | null; notify?: string | null; verifiedName?: string | null }) {
    if (!c?.id) return;
    const name = c.name || c.verifiedName || c.notify;
    if (!name) return;
    const jid = jidNormalizedUser(c.id);
    this.contactNames[jid] = name;
    if (this.chats[jid] && /^\+?\d+$/.test(this.chats[jid].name)) this.chats[jid].name = name;
  }

  private noteChat(id: string | null | undefined, name: string | null | undefined, at: number) {
    if (!id || id === 'status@broadcast' || id.endsWith('@newsletter') || id.endsWith('@broadcast')) return;
    const jid = jidNormalizedUser(id);
    const prev = this.chats[jid];
    const label = name || prev?.name || this.contactNames[jid] || (isJidGroup(jid) ? 'Group' : `+${jid.split('@')[0]}`);
    this.chats[jid] = { jid, name: label, isGroup: !!isJidGroup(jid), lastAt: Math.max(prev?.lastAt || 0, at || 0), lastKey: prev?.lastKey };
  }

  /** Record a message: always the chat's newest key/time; the content only for selected chats (or the in-memory buffer). Returns the message when a selected chat got a new one. */
  private ingest(m: WAMessage): WhatsAppMessage | null {
    // WhatsApp addresses many chats and senders by LID (privacy id) now; Baileys 7 gives the phone-number form as *Alt.
    const remote = m.key?.remoteJid?.endsWith('@lid') && m.key.remoteJidAlt ? m.key.remoteJidAlt : m.key?.remoteJid;
    const chatJid = remote ? jidNormalizedUser(remote) : '';
    if (!chatJid || chatJid === 'status@broadcast' || chatJid.endsWith('@newsletter')) return null;
    const text = this.textOf(m);
    if (text === null) return null;
    const at = this.seconds(m.messageTimestamp);
    this.noteChat(chatJid, null, at);
    const chat = this.chats[chatJid];
    if (at >= chat.lastAt) chat.lastKey = m.key;
    const senderJid = m.key.fromMe ? this.me || 'me' : jidNormalizedUser(m.key.participantAlt || m.key.participant || chatJid);
    const msg: WhatsAppMessage = {
      id: m.key.id || `${chatJid}-${at}`,
      chatJid,
      sender: m.key.fromMe ? 'You' : m.pushName || this.contactNames[senderJid] || `+${senderJid.split('@')[0]}`,
      fromMe: !!m.key.fromMe,
      at,
      text,
      hiring: Array.from(new Set((text.match(HIRING_RE) || []).map((s) => s.toLowerCase()))).slice(0, 6),
      links: Array.from(new Set(text.match(/https?:\/\/[^\s<>"')]+/gi) || [])).slice(0, 10),
    };
    if (this.selected.has(chatJid)) {
      const known = (this.messages[chatJid] || []).some((x) => x.id === msg.id);
      this.messages[chatJid] = this.merge(this.messages[chatJid] || [], [msg], MAX_PER_CHAT);
      return known ? null : msg;
    }
    this.buffer[chatJid] = this.merge(this.buffer[chatJid] || [], [msg], BUFFER_PER_CHAT);
    return null;
  }

  private announce(fresh: WhatsAppMessage[]) {
    if (!fresh.length) return;
    this.eventsGateway.server?.emit('whatsapp:update', this.status());
    for (const fn of this.listeners) {
      try {
        fn(fresh);
      } catch (e: any) {
        this.logger.warn(`WhatsApp listener: ${e.message}`);
      }
    }
  }

  /**
   * Ask the phone for the HISTORY_PAGE messages before the oldest one stored for a selected chat. The answer comes
   * back as a history batch, which calls this again, so a chat walks back HISTORY_ROUNDS pages. Only goes to the
   * owner's own phone (a peer data request), never to the chat. Needs the phone online.
   */
  private backfill(jid: string) {
    if (!this.sock || this.state !== 'connected' || !this.selected.has(jid)) return;
    const rounds = this.historyRounds[jid] || 0;
    if (rounds >= HISTORY_ROUNDS || (this.messages[jid] || []).length >= MAX_PER_CHAT) return;
    if (Date.now() - (this.historyAskedAt[jid] || 0) < 60000) return;
    const oldest = (this.messages[jid] || [])[0];
    const anchor = oldest
      ? { key: { remoteJid: jid, id: oldest.id, fromMe: oldest.fromMe }, at: oldest.at }
      : this.chats[jid]?.lastKey && this.chats[jid].lastAt
        ? { key: this.chats[jid].lastKey as WAMessageKey, at: this.chats[jid].lastAt }
        : // Nothing seen from this chat yet: ask for what came before now (phones do not always answer this form;
          // otherwise the first message that arrives becomes the anchor).
          rounds === 0
          ? { key: { remoteJid: jid, id: '', fromMe: false } as WAMessageKey, at: Math.floor(Date.now() / 1000) }
          : null;
    if (!anchor) return;
    this.historyRounds[jid] = rounds + 1;
    this.historyAskedAt[jid] = Date.now();
    this.sock
      .fetchMessageHistory(HISTORY_PAGE, anchor.key, anchor.at * 1000)
      .then(() => this.logger.log(`WhatsApp: asked the phone for ${HISTORY_PAGE} older messages of ${this.chatName(jid)} (round ${rounds + 1})`))
      .catch((e) => this.logger.warn(`WhatsApp history request for ${this.chatName(jid)}: ${e.message}`));
  }

  /** The owner's own "Message yourself" chat: addressed by his phone-number jid or his LID. */
  private isSelfChat(m: WAMessage): boolean {
    if (!m.key?.fromMe) return false;
    const ids = [m.key.remoteJid, (m.key as any).remoteJidAlt].filter(Boolean).map((j) => jidNormalizedUser(j as string));
    const lid = (this.sock?.user as any)?.lid;
    const mine = [this.me, lid ? jidNormalizedUser(lid) : null].filter(Boolean) as string[];
    return ids.some((i) => mine.includes(i));
  }

  /**
   * Owner rule 2026-12-28: a screenshot (or a job link) the owner sends to himself is a job to apply to. Only fresh
   * messages count (sent in the last 3 hours, so a share made while the PC was off or the backend was restarting is
   * still picked up); the screenshot-apply store remembers message ids, so a reconnect never applies one twice.
   */
  private async checkSelfShare(m: WAMessage) {
    if (!this.selfListeners.length || !this.isSelfChat(m)) return;
    const at = this.seconds(m.messageTimestamp);
    if (Date.now() / 1000 - at > 3 * 3600) return;
    const c: any = extractMessageContent(m.message);
    if (!c) return;
    const text = String(c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || '');
    let image: Buffer | null = null;
    if (c.imageMessage) {
      image = (await downloadMediaMessage(m, 'buffer', {}, { logger: quietLogger(this.logger), reuploadRequest: this.sock!.updateMediaMessage })) as Buffer;
    }
    // Plain notes to self are left alone: only images, or text carrying a job link.
    if (!image && !/linkedin\.com\/(comm\/)?jobs\/|currentJobId=\d/i.test(text)) return;
    const share: SelfShare = { id: m.key.id || `self-${at}`, at, text, image };
    this.logger.log(`WhatsApp: owner shared a job ${image ? `screenshot (${Math.round(image.length / 1024)} KB)` : 'link'}`);
    for (const fn of this.selfListeners) {
      try {
        fn(share);
      } catch (e: any) {
        this.logger.warn(`WhatsApp self-share listener: ${e.message}`);
      }
    }
  }

  /** Readable text of a message, a short label for media without a caption, or null for protocol/reaction noise. */
  private textOf(m: WAMessage): string | null {
    const c: any = extractMessageContent(m.message);
    if (!c) return null;
    const t = c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || c.documentMessage?.caption;
    if (t) return String(t);
    if (c.documentMessage) return `[document: ${c.documentMessage.fileName || 'file'}]`;
    if (c.imageMessage) return '[image]';
    if (c.videoMessage) return '[video]';
    if (c.audioMessage) return '[voice message]';
    if (c.contactMessage) return `[contact: ${c.contactMessage.displayName || ''}]`;
    if (c.locationMessage) return '[location]';
    if (c.pollCreationMessage || c.pollCreationMessageV3) return `[poll: ${(c.pollCreationMessage || c.pollCreationMessageV3).name || ''}]`;
    return null;
  }

  private seconds(t: any): number {
    if (typeof t === 'number') return t;
    if (t && typeof t.toNumber === 'function') return t.toNumber();
    return Number(t) || Math.floor(Date.now() / 1000);
  }

  private merge(a: WhatsAppMessage[], b: WhatsAppMessage[], cap = MAX_PER_CHAT): WhatsAppMessage[] {
    const byId = new Map<string, WhatsAppMessage>();
    for (const m of [...a, ...b]) byId.set(m.id, m);
    return Array.from(byId.values())
      .sort((x, y) => x.at - y.at)
      .slice(-cap);
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 2000);
  }

  private flush() {
    this.writeJson(this.chatsPath, this.chats);
    this.writeJson(this.messagesPath, this.messages);
  }

  private readJson<T>(file: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(file: string, data: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  }
}
