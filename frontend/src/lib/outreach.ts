import type { OutreachConnection, OutreachRecord } from './api';

/** Badge colour for an HR outreach status. */
export const outreachStatusClass = (status: OutreachRecord['status']) =>
  status === 'sent' || status === 'emailed' ? 'badge-applied' : status === 'replied' ? 'badge-interview' : status === 'failed' ? 'badge-rejected' : status === 'skipped' ? 'badge-viewed' : 'badge-pending';

/** A draft is "waiting" when a contact exists and only the owner's Send is missing. */
export const isWaitingForSend = (r: OutreachRecord) => !!r.contact && (r.status === 'draft' || r.status === 'sending');

/** The contact replied and asked for an email that the owner has not sent yet. */
export const needsEmailAction = (r: OutreachRecord) => r.status === 'replied' && !!r.email && r.email.status !== 'sent';

/** The LinkedIn message itself is done (sent, answered, or followed up by email). */
export const messageDone = (r: OutreachRecord) => r.status === 'sent' || r.status === 'replied' || r.status === 'emailed';

/** Human wording for the connection request state. */
export const connectionText = (c?: OutreachConnection) => {
  if (!c || c.status === 'not_sent') return 'Not connected';
  if (c.status === 'pending') return `Request pending${c.requestedAt ? ` since ${new Date(c.requestedAt).toLocaleDateString()}` : ''}`;
  if (c.status === 'accepted') return `Connected${c.acceptedAt ? `, accepted ${new Date(c.acceptedAt).toLocaleDateString()}` : ''}`;
  if (c.status === 'withdrawn') return 'No longer pending';
  if (c.status === 'failed') return 'Connect failed';
  if (c.status === 'unavailable') return 'No Connect offered by LinkedIn';
  if (c.status === 'following') return `Following (no Connect offered)${c.followedAt ? ` since ${new Date(c.followedAt).toLocaleDateString()}` : ''}`;
  return 'Status unknown';
};

export const connectionClass = (c?: OutreachConnection) =>
  c?.status === 'accepted' ? 'badge-interview' : c?.status === 'pending' ? 'badge-shortlisted' : c?.status === 'failed' ? 'badge-rejected' : 'badge-viewed';

/** Whether the owner's Connect button makes sense for this state. */
export const canSendConnect = (c?: OutreachConnection) => !c || ['not_sent', 'withdrawn', 'failed', 'unavailable', 'unknown'].includes(c.status);

/** Message from a failed request (axios error or plain Error). */
export const requestError = (e: unknown) => {
  const err = e as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return err?.response?.data?.message || err?.message || 'Request failed';
};
