import { E2E_MAILPIT_URL } from "./env";

interface MailpitAddress {
  Address: string;
  Name?: string;
}

interface MailpitSummary {
  ID: string;
  Created: string;
  Subject: string;
  To: MailpitAddress[];
  Snippet?: string;
}

interface MailpitListResponse {
  messages: MailpitSummary[];
}

export interface MailpitMessage {
  ID: string;
  Created: string;
  Subject: string;
  To: MailpitAddress[];
  Text: string;
  HTML: string;
}

export interface WaitForEmailOptions {
  to: string;
  subjectContains?: string;
  /** Epoch milliseconds; only messages created at or after `sinceMs - 2000` match. */
  sinceMs?: number;
  timeoutMs?: number;
}

/**
 * Polls Mailpit until a matching email arrives for `to`.
 * Never wipes the global Mailpit inbox so concurrent E2E runs stay isolated.
 */
export async function waitForEmail({
  to,
  subjectContains,
  sinceMs = 0,
  timeoutMs = 15_000,
}: WaitForEmailOptions): Promise<MailpitMessage> {
  const target = to.toLowerCase();
  const subjectNeedle = subjectContains?.toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const res = await fetch(`${E2E_MAILPIT_URL}/api/v1/messages?limit=50`);
    if (res.ok) {
      const data = (await res.json()) as MailpitListResponse;
      const match = (data.messages ?? []).find((msg) => {
        const recipients = (msg.To ?? []).map((r) => r.Address.toLowerCase());
        if (!recipients.includes(target)) return false;
        if (
          subjectNeedle &&
          !msg.Subject.toLowerCase().includes(subjectNeedle)
        ) {
          return false;
        }
        if (sinceMs > 0) {
          const createdMs = Date.parse(msg.Created);
          if (Number.isFinite(createdMs) && createdMs < sinceMs - 2_000) {
            return false;
          }
        }
        return true;
      });

      if (match) {
        const detailRes = await fetch(
          `${E2E_MAILPIT_URL}/api/v1/message/${encodeURIComponent(match.ID)}`,
        );
        if (detailRes.ok) {
          return (await detailRes.json()) as MailpitMessage;
        }
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `Timed out waiting for Mailpit email to ${to}` +
      (subjectContains ? ` (subject containing "${subjectContains}")` : ""),
  );
}

/**
 * Extracts the `/auth/verify?token=...` magic link from a Mailpit message.
 */
export function extractMagicLink(message: MailpitMessage): string {
  const sources = [message.Text ?? "", message.HTML ?? ""];
  for (const raw of sources) {
    const cleaned = raw.replaceAll("&amp;", "&");
    const match = cleaned.match(
      /https?:\/\/[^\s"'<>]+\/auth\/verify\?token=[A-Za-z0-9_-]+/,
    );
    if (match) return match[0];
  }
  throw new Error(
    `Could not find /auth/verify?token=... link in email "${message.Subject}"`,
  );
}
