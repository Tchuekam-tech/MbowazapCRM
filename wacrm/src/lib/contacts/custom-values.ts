export interface CustomValueRow {
  contact_id: string;
  custom_field_id: string;
  value: string;
}

/**
 * What to write for the custom fields somebody edited: only what changed,
 * so a failed save leaves the rest stored and a teammate's edit to another
 * field survives.
 */
export function customValueChanges(
  contactId: string,
  saved: Record<string, string>,
  edited: Record<string, string>
): { upserts: CustomValueRow[]; removedFieldIds: string[] } {
  const upserts: CustomValueRow[] = [];
  const removedFieldIds: string[] = [];
  for (const [fieldId, raw] of Object.entries(edited)) {
    const value = raw.trim();
    const before = saved[fieldId] ?? '';
    if (value === before.trim()) continue;
    if (value) upserts.push({ contact_id: contactId, custom_field_id: fieldId, value });
    else removedFieldIds.push(fieldId);
  }
  return { upserts, removedFieldIds };
}
