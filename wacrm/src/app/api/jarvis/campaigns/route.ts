import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { canSendMessages } from '@/lib/auth/roles';
import { hasServiceRoleKey, supabaseAdmin } from '@/lib/flows/admin-client';
import {
  checkWhatsAppSendReadiness,
  createJarvisCampaign,
  listJarvisCampaigns,
  processActiveJarvisCampaigns,
  updateJarvisCampaign,
} from '@/lib/jarvis/campaign-engine';
import { parseRawContactList } from '@/lib/jarvis/campaign-parser';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId, role } = await getCurrentAccount();
    // A tick sends messages, so it needs the same role as sending; viewers
    // polling this page only read.
    const shouldTick =
      request.nextUrl.searchParams.get('tick') === '1' && canSendMessages(role);
    const workDb = hasServiceRoleKey() ? supabaseAdmin() : supabase;

    if (shouldTick) {
      await processActiveJarvisCampaigns(workDb, {
        accountId,
        maxRuntimeMs: 0,
        allowSleepBetweenSends: false,
      }).catch((err) => {
        console.warn('[api/jarvis/campaigns] tick error:', err);
      });
    }

    const campaigns = await listJarvisCampaigns(workDb, accountId, 10);
    return NextResponse.json({ campaigns });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const workDb = hasServiceRoleKey() ? supabaseAdmin() : supabase;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    // Tick action (client-assisted non-blocking due check)
    if (body.action === 'tick') {
      const stats = await processActiveJarvisCampaigns(workDb, {
        accountId,
        campaignId: typeof body.campaignId === 'string' ? body.campaignId : undefined,
        maxRuntimeMs: 0,
        allowSleepBetweenSends: false,
      });
      const campaigns = await listJarvisCampaigns(workDb, accountId, 10);
      return NextResponse.json({ success: true, stats, campaigns });
    }

    // Control / update existing campaign (start, resume, pause, cancel, edit template/delays)
    if (typeof body.campaignId === 'string' && body.campaignId) {
      const action =
        body.action === 'start' ||
        body.action === 'resume' ||
        body.action === 'pause' ||
        body.action === 'cancel'
          ? body.action
          : undefined;

      if (action === 'start' || action === 'resume') {
        const readiness = await checkWhatsAppSendReadiness(workDb, accountId);
        if (!readiness.ready) {
          return NextResponse.json(
            { error: readiness.reason || 'WhatsApp is not connected' },
            { status: 409 }
          );
        }
      }

      const updated = await updateJarvisCampaign(workDb, accountId, body.campaignId, {
        action,
        messageTemplate:
          typeof body.messageTemplate === 'string' ? body.messageTemplate : undefined,
        personalizeWithName:
          typeof body.personalizeWithName === 'boolean' ? body.personalizeWithName : undefined,
        minDelaySeconds:
          typeof body.minDelaySeconds === 'number' ? body.minDelaySeconds : undefined,
        maxDelaySeconds:
          typeof body.maxDelaySeconds === 'number' ? body.maxDelaySeconds : undefined,
        name: typeof body.name === 'string' ? body.name : undefined,
      });

      if (updated.status === 'running') {
        await processActiveJarvisCampaigns(workDb, {
          accountId,
          campaignId: updated.id,
          maxRuntimeMs: 0,
          allowSleepBetweenSends: false,
        }).catch(() => null);
      }

      const freshList = await listJarvisCampaigns(workDb, accountId, 10);
      const fresh = freshList.find((c) => c.id === updated.id) ?? updated;
      return NextResponse.json({ success: true, campaign: fresh, campaigns: freshList });
    }

    // Create new campaign
    const rawContactsText = typeof body.contactsText === 'string' ? body.contactsText : '';
    const messageTemplate = typeof body.messageTemplate === 'string' ? body.messageTemplate : '';
    const readiness = await checkWhatsAppSendReadiness(workDb, accountId);
    const parsed = parseRawContactList(rawContactsText, {
      defaultCountryCode: readiness.defaultCountryCode,
    });

    const autoStart = Boolean(body.autoStart) && readiness.ready;
    const created = await createJarvisCampaign(workDb, {
      accountId,
      userId,
      name:
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim()
          : `Outreach Campaign (${parsed.contacts.length} contacts)`,
      messageTemplate,
      contacts: parsed.contacts,
      skippedInvalid: parsed.skippedInvalid,
      minDelaySeconds:
        typeof body.minDelaySeconds === 'number' ? body.minDelaySeconds : 5,
      maxDelaySeconds:
        typeof body.maxDelaySeconds === 'number' ? body.maxDelaySeconds : 20,
      autoStart,
      personalizeWithName: body.personalizeWithName !== false,
    });

    if (created.status === 'running') {
      await processActiveJarvisCampaigns(workDb, {
        accountId,
        campaignId: created.id,
        maxRuntimeMs: 0,
        allowSleepBetweenSends: false,
      }).catch(() => null);
    }

    const campaigns = await listJarvisCampaigns(workDb, accountId, 10);
    return NextResponse.json({
      success: true,
      campaign: campaigns.find((c) => c.id === created.id) ?? created,
      campaigns,
      readinessWarning: !readiness.ready ? readiness.reason : null,
    });
  } catch (err) {
    if (err instanceof Error && !('status' in err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return toErrorResponse(err);
  }
}
