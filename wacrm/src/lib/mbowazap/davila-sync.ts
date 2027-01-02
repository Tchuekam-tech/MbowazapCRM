import type { SupabaseClient } from '@supabase/supabase-js';
import { createMbowazapClient } from './client';
import { isDavilaRevoked } from './davila';
import { readMbowazapEnv } from './env';

/**
 * Switch Davila off on the bot for accounts `MBOWAZAP_DAVILA_ACCOUNT_IDS`
 * leaves out. The bot keeps its own copy of the switch, so without this it
 * goes on answering until the number reconnects.
 *
 * The row changes only once the bot has confirmed, so a failure is retried on
 * the next tick and finished accounts are not looked at again.
 */
export async function retireRevokedDavila(
  db: SupabaseClient
): Promise<{ retired: number; failed: number }> {
  const result = { retired: 0, failed: 0 };
  const env = readMbowazapEnv();
  if (!env.ok) return result;

  const { data, error } = await db
    .from('whatsapp_config')
    .select('id, account_id, mbowazap_session')
    .eq('provider', 'mbowazap')
    .eq('mbowazap_brain', 'tchuekbot')
    .not('mbowazap_session', 'is', null);
  if (error) throw new Error(`Davila lookup failed: ${error.message}`);

  const revoked = (data ?? [])
    .filter((row) => isDavilaRevoked(row.account_id))
    .slice(0, 20);
  const client = createMbowazapClient(env.env);
  await Promise.all(
    revoked.map(async (row) => {
      try {
        await client.setBrain(row.mbowazap_session, false);
        const { error: updateError } = await db
          .from('whatsapp_config')
          .update({ mbowazap_brain: 'wacrm' })
          .eq('id', row.id)
          .eq('mbowazap_session', row.mbowazap_session);
        if (updateError) throw new Error(updateError.message);
        result.retired += 1;
      } catch (err) {
        result.failed += 1;
        console.warn('[mbowazap] could not switch Davila off:', err);
      }
    })
  );
  return result;
}
