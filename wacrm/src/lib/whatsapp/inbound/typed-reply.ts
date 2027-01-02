// A customer who answers a menu by typing "2" or the option's label picked
// that option just like a tap does. On MboWazap numbers it is the only way to
// answer: buttons and lists go out as a numbered text menu.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  interactiveOptions,
  type InteractiveMessagePayload,
} from '@/lib/whatsapp/interactive';

/** Longest text that can still be an option: a number plus a 24-character title. */
const MAX_REPLY_LENGTH = 40;
/** How far back the pending menu may be. */
const LOOKBACK = 12;

function normalize(text: string): string {
  return text
    .normalize('NFKC')
    // Keycap emoji ("2️⃣") are a digit plus these two marks.
    .replace(/[\uFE0F\u20E3]/g, '')
    .replace(/\u{1F51F}/gu, '10')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The id of the option `text` picks, or null when it picks none (or is ambiguous). */
export function matchTypedReply(
  payload: InteractiveMessagePayload,
  text: string
): string | null {
  if (text.length > MAX_REPLY_LENGTH) return null;
  const typed = normalize(text);
  if (!typed) return null;
  const options = interactiveOptions(payload);

  const byTitle = (title: string): string | null => {
    const hits = options.filter((o) => normalize(o.title) === title);
    return hits.length === 1 ? hits[0].id : null;
  };
  const titled = byTitle(typed);
  if (titled) return titled;

  // "2", "#2", "2.", "(2)", "option 2", "n° 2" — or the whole line, "2. Pricing".
  const numbered = typed.match(
    /^(?:option|choice|choix|opci[oó]n|op[cç][aã]o|n[°ºo]?\.?|#|\()?\s*(\d{1,2})\s*[.):-]?(?:\s+(.+))?$/
  );
  if (!numbered) return byTitle(typed.replace(/[.!?]+$/, ''));
  const option = options[Number(numbered[1]) - 1];
  if (!option) return null;
  if (numbered[2] && normalize(option.title) !== numbered[2]) return null;
  return option.id;
}

interface ThreadRow {
  id: string;
  message_id: string | null;
  sender_type: string;
  interactive_payload: InteractiveMessagePayload | null;
  reply_to_message_id: string | null;
}

/**
 * The option a typed message picks from the menu the customer is answering:
 * the message they quoted, or the last menu sent to them. Once a later
 * question has been asked and answered, an old menu no longer counts — "2"
 * may then be the answer to "How many people?".
 */
export async function resolveTypedReply(
  db: SupabaseClient,
  conversationId: string,
  messageId: string,
  text: string | null
): Promise<string | null> {
  if (!text || text.length > MAX_REPLY_LENGTH) return null;
  const { data, error } = await db
    .from('messages')
    .select('id, message_id, sender_type, interactive_payload, reply_to_message_id')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(LOOKBACK);
  if (error) {
    console.error('[inbound] pending menu lookup failed:', error.message);
    return null;
  }
  const rows = (data ?? []) as ThreadRow[];

  const quotedId = rows.find((r) => r.message_id === messageId)?.reply_to_message_id;
  const quoted = quotedId ? rows.find((r) => r.id === quotedId) : undefined;
  if (quoted?.interactive_payload) return matchTypedReply(quoted.interactive_payload, text);

  let askedSomethingElse = false;
  for (const row of rows) {
    if (row.message_id === messageId) continue;
    if (row.sender_type === 'customer') {
      if (askedSomethingElse) return null;
    } else if (row.interactive_payload) {
      return matchTypedReply(row.interactive_payload, text);
    } else {
      askedSomethingElse = true;
    }
  }
  return null;
}
