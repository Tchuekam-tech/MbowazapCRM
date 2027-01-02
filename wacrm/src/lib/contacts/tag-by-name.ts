import type { SupabaseClient } from '@supabase/supabase-js';

import { OPT_OUT_TAG_NAME } from './opt-out';
import { resolveImportTagIds } from './resolve-import-tags';
import { addContactTagAndDispatch } from './tag-events';

interface TagOwner {
  accountId: string;
  /** Recorded as the creator when the tag doesn't exist yet. */
  ownerUserId: string;
}

/** Tag the contact by name, creating the tag on first use. */
export async function tagContactByName(
  db: SupabaseClient,
  { accountId, ownerUserId }: TagOwner,
  contactId: string,
  tagName: string
): Promise<void> {
  const { tagIdByKey } = await resolveImportTagIds(db, {
    accountId,
    userId: ownerUserId,
    tagNames: [tagName],
    canCreateTags: true,
  });
  const tagId = tagIdByKey.get(tagName.toLowerCase());
  if (!tagId) return;
  // Fires tag_added automations only for a newly-added tag, so a
  // redelivered event can't trigger them twice.
  await addContactTagAndDispatch({ db, accountId, contactId, tagId });
}

/** Keep campaigns, broadcasts, drips and proactive messages away from this contact. */
export function markContactOptedOut(
  db: SupabaseClient,
  owner: TagOwner,
  contactId: string
): Promise<void> {
  return tagContactByName(db, owner, contactId, OPT_OUT_TAG_NAME);
}
