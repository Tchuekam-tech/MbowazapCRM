import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { readMbowazapEnv } from '@/lib/mbowazap/env';
import { createMbowazapClient } from '@/lib/mbowazap/client';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const ctx = await requireRole('admin');

    const { data: config, error: configError } = await ctx.supabase
      .from('whatsapp_config')
      .select('id, provider, mbowazap_session, mbowazap_state, mbowazap_pairing_ref')
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (configError) {
      return NextResponse.json(
        { ok: false, error: 'Database error reading configuration' },
        { status: 500 }
      );
    }

    if (!config || config.provider !== 'mbowazap') {
      return NextResponse.json({ ok: true, disconnected: true });
    }

    // Sever Baileys socket and cleanup credentials on the bot
    const envResult = readMbowazapEnv();
    if (envResult.ok) {
      const client = createMbowazapClient(envResult.env);
      // While pairing, the session is only a number somebody typed: cancel our
      // own attempt, never log out whoever that number belongs to.
      if (config.mbowazap_state === 'pairing') {
        if (config.mbowazap_pairing_ref) {
          const pairingRef = config.mbowazap_pairing_ref;
          try {
            await client.cancelPairing(
              config.mbowazap_session
                ? { method: 'code', phone: config.mbowazap_session, pairingRef }
                : { method: 'qr', pairingRef }
            );
          } catch (err) {
            console.warn('[mbowazap/disconnect] remote pairing cancel warning:', err);
          }
        }
      } else if (config.mbowazap_session) {
        try {
          await client.logout(config.mbowazap_session);
        } catch (err) {
          console.warn('[mbowazap/disconnect] remote logout warning:', err);
        }
      }
    }

    // Members can't write this table themselves (migration 063).
    const { error: updateError } = await supabaseAdmin()
      .from('whatsapp_config')
      .update({
        mbowazap_state: 'disconnected',
        status: 'disconnected',
        mbowazap_session: null,
        mbowazap_pairing_ref: crypto.randomUUID(),
        mbowazap_display_name: null,
        updated_at: new Date().toISOString(),
      })
      .eq('account_id', ctx.accountId)
      .eq('provider', 'mbowazap');

    if (updateError) {
      return NextResponse.json(
        { ok: false, error: `Failed to disconnect session: ${updateError.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, disconnected: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
