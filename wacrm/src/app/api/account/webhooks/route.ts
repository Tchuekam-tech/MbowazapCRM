// ============================================================
// /api/account/webhooks
//
//   GET  — list this account's outbound webhook endpoints.
//   POST — register a new HTTPS webhook endpoint (admin+ only).
//
// Cookie-session authenticated mirror of `/api/v1/webhooks` for the
// dashboard Settings -> Webhooks tab. The signing secret is stored
// AES-256-GCM-encrypted and returned in plaintext ONCE in POST.
// ============================================================

import { NextResponse } from 'next/server';

import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { encrypt } from '@/lib/whatsapp/encryption';
import { normalizeEvents } from '@/lib/webhooks/events';
import {
  WEBHOOK_PUBLIC_COLUMNS,
  serializeWebhookEndpoint,
  generateWebhookSecret,
  normalizeWebhookUrl,
} from '@/lib/webhooks/endpoints';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    const { data, error } = await ctx.supabase
      .from('webhook_endpoints')
      .select(WEBHOOK_PUBLIC_COLUMNS)
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[GET /api/account/webhooks] list error:', error);
      return NextResponse.json(
        { error: 'Failed to load webhook endpoints' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      webhooks: (data ?? []).map((row) =>
        serializeWebhookEndpoint(row as Record<string, unknown>)
      ),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');

    const limit = checkRateLimit(
      `admin:webhookCreate:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Request body must be a JSON object' },
        { status: 400 }
      );
    }

    const url = normalizeWebhookUrl(body.url);
    if (!url) {
      return NextResponse.json(
        { error: "'url' must be a valid https:// URL" },
        { status: 400 }
      );
    }

    const events = normalizeEvents(body.events);
    if (!events) {
      return NextResponse.json(
        { error: "'events' must be a non-empty array of known event names" },
        { status: 400 }
      );
    }

    const secret = generateWebhookSecret();

    const { data: created, error } = await ctx.supabase
      .from('webhook_endpoints')
      .insert({
        account_id: ctx.accountId,
        created_by: ctx.userId,
        url,
        secret: encrypt(secret),
        events,
      })
      .select(WEBHOOK_PUBLIC_COLUMNS)
      .single();

    if (error || !created) {
      console.error('[POST /api/account/webhooks] create error:', error);
      return NextResponse.json(
        { error: 'Failed to create webhook endpoint' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        webhook: serializeWebhookEndpoint(created as Record<string, unknown>),
        secret,
      },
      { status: 201 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
