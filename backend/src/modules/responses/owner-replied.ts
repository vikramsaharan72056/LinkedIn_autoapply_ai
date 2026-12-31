/**
 * Owner rule 2026-12-30 ("I already replied to that ... this can't be done again"): an employer email the owner has
 * already answered is never listed as waiting for him. Proof of an answer is a mail in his Sent folder written after
 * the employer's email that either replies to it (In-Reply-To) or goes to the same sender.
 */

export interface SentMail {
  to: string[];
  inReplyTo?: string;
  date: Date;
}

export interface OpenMail {
  id: string;
  fromAddress: string;
  messageId: string;
  receivedAt: Date;
}

export function answeredByOwner(open: OpenMail[], sent: SentMail[]): string[] {
  const norm = (s: string) => (s || '').toLowerCase().trim();
  return open
    .filter((o) => {
      const from = norm(o.fromAddress);
      return sent.some(
        (s) =>
          s.date.getTime() > new Date(o.receivedAt).getTime() &&
          ((!!s.inReplyTo && norm(s.inReplyTo) === norm(o.messageId)) || (!!from && s.to.map(norm).includes(from))),
      );
    })
    .map((o) => o.id);
}
