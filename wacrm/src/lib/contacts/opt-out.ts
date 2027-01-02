// Who must not receive outbound campaigns: how a customer asks for it, and
// the tag every engine that sends unprompted messages checks for.

import type { SupabaseClient } from '@supabase/supabase-js';

import { chunk, fetchAllRows } from '@/lib/supabase/fetch-all';

/** The tag written when a customer asks us to stop. */
export const OPT_OUT_TAG_NAME = 'Opted out';

export function isOptOutTagName(name: string | null | undefined): boolean {
  const n = (name ?? '').toLowerCase();
  return n.includes('opt-out') || n.includes('opted out') || n === 'stop';
}

/** Whole messages that can only mean "stop writing to me". */
const OPT_OUT_MESSAGES = new Set([
  // English
  'stop', 'stop all', 'stop messages', 'unsubscribe', 'unsubscribe me', 'opt out', 'optout',
  // French
  'arret', 'arreter', 'arretez', 'stop pub', 'desabonner', 'me desabonner', 'se desabonner',
  'desabonnement', 'desabonnez moi', 'desinscrire', 'me desinscrire', 'se desinscrire',
  'desinscription', 'desinscrivez moi',
  // Spanish and Portuguese
  'baja', 'darme de baja', 'parar', 'cancelar suscripcion', 'cancelar inscricao', 'descadastrar',
  // Korean
  '수신거부', '수신 거부', '구독취소', '구독 취소',
]);

/** Phrases that mean the same inside a short message. */
const OPT_OUT_PHRASES = [
  'stop messaging me', 'stop texting me', 'stop sending me', 'do not contact me',
  'don t contact me', 'do not message me', 'don t message me', 'remove me from your list',
  'ne plus m ecrire', 'ne plus mecrire', 'ne m ecrivez plus', 'arrete de m ecrire',
  'arretez de m ecrire', 'arrete de mecrire', 'arretez de mecrire', 'arretez de m envoyer',
  'supprimez mon numero', 'ne me contactez plus',
  'dejen de escribirme', 'deja de escribirme', 'no me escriban mas',
  'pare de me enviar', 'parem de me enviar',
];

const MAX_PHRASE_WORDS = 10;

/**
 * True when the message asks us to stop writing. Deliberately narrow:
 * "cancel" or "not interested" can be about an order, so only wording that
 * is about the messages themselves counts.
 */
export function isOptOutRequest(text: string | null | undefined): boolean {
  const clean = (text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!clean) return false;
  if (OPT_OUT_MESSAGES.has(clean)) return true;
  if (clean.split(' ').length > MAX_PHRASE_WORDS) return false;
  const padded = ` ${clean} `;
  return OPT_OUT_PHRASES.some((phrase) => padded.includes(` ${phrase} `));
}

/** Every contact carrying at least one of `tagIds`. */
export async function loadContactIdsWithTags(
  db: SupabaseClient,
  tagIds: readonly string[],
): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const part of chunk(tagIds)) {
    const rows = await fetchAllRows<{ contact_id: string }>((from, to) =>
      db
        .from('contact_tags')
        .select('contact_id')
        .in('tag_id', part)
        .order('id')
        .range(from, to),
    );
    for (const row of rows) ids.add(row.contact_id);
  }
  return ids;
}

/**
 * Contacts tagged as opted out. Pass `accountId` when `db` is a
 * service-role client; a user-scoped one is already limited by RLS.
 */
export async function loadOptedOutContactIds(
  db: SupabaseClient,
  accountId?: string,
): Promise<Set<string>> {
  const tags = await fetchAllRows<{ id: string; name: string | null }>(
    (from, to) => {
      const query = db.from('tags').select('id, name');
      return (accountId ? query.eq('account_id', accountId) : query)
        .order('id')
        .range(from, to);
    },
  );
  const optOutTagIds = tags.filter((t) => isOptOutTagName(t.name)).map((t) => t.id);
  return loadContactIdsWithTags(db, optOutTagIds);
}

/**
 * Whether one contact has opted out. Throws when it can't tell: not
 * knowing is not permission to message them.
 */
export async function isContactOptedOut(
  db: SupabaseClient,
  contactId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('contact_tags')
    .select('tags(name)')
    .eq('contact_id', contactId);
  if (error) throw new Error(`opt-out check failed: ${error.message}`);
  return ((data ?? []) as unknown as { tags: TagName | TagName[] | null }[]).some(
    ({ tags }) => isOptOutTagName((Array.isArray(tags) ? tags[0] : tags)?.name),
  );
}

interface TagName {
  name: string | null;
}
