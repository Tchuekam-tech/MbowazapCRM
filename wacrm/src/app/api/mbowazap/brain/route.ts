import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { readMbowazapEnv } from '@/lib/mbowazap/env';
import { canUseDavila } from '@/lib/mbowazap/davila';
import { createMbowazapClient } from '@/lib/mbowazap/client';

export const dynamic = 'force-dynamic';

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireRole('admin');

    const body = await req.json().catch(() => null);
    const brain = body?.brain;
    if (brain !== 'tchuekbot' && brain !== 'wacrm') {
      return NextResponse.json(
        { ok: false, error: "brain must be either 'tchuekbot' or 'wacrm'" },
        { status: 400 }
      );
    }

    const { data: config, error: configError } = await ctx.supabase
      .from('whatsapp_config')
      .select('id, mbowazap_session, mbowazap_state, mbowazap_brain')
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (configError) {
      return NextResponse.json(
        { ok: false, error: 'Database error reading configuration' },
        { status: 500 }
      );
    }

    if (
      brain === 'tchuekbot' &&
      !canUseDavila(ctx.accountId, config?.mbowazap_brain)
    ) {
      return NextResponse.json(
        { ok: false, error: 'Davila is not available for this account' },
        { status: 403 }
      );
    }

    // Members can't write this table themselves (migration 063).
    const { error: updateError } = await supabaseAdmin()
      .from('whatsapp_config')
      .update({
        mbowazap_brain: brain,
        updated_at: new Date().toISOString(),
      })
      .eq('account_id', ctx.accountId);

    if (updateError) {
      return NextResponse.json(
        { ok: false, error: `Failed to update brain setting: ${updateError.message}` },
        { status: 500 }
      );
    }

    // Synchronize to TchuekBot. The bot stores the switch on disk and
    // needs no live WhatsApp socket for it, so sync whenever a number is
    // paired — also mid-reconnect, when skipping it would leave Davila
    // answering alongside wacrm.
    let botSync: 'synced' | 'failed' | 'not_applicable' = 'not_applicable';
    const envResult = readMbowazapEnv();
    if (envResult.ok && config?.mbowazap_session) {
      try {
        const client = createMbowazapClient(envResult.env);
        await client.setBrain(config.mbowazap_session, brain === 'tchuekbot');
        botSync = 'synced';
      } catch (err) {
        botSync = 'failed';
        console.warn('[mbowazap/brain] remote brain update warning:', err);
      }
    } else if (config?.mbowazap_session && !envResult.ok) {
      botSync = 'failed';
    }

    return NextResponse.json({ ok: true, brain, bot_sync: botSync });
  } catch (err) {
    return toErrorResponse(err);
  }
}
