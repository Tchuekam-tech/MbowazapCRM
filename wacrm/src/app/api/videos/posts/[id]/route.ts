import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { decrypt } from '@/lib/whatsapp/encryption';
import { serverCache } from '@/lib/server/cache';
import { BufferApiError, createBufferClient } from '@/lib/marketing/buffer-client';
import { extractGrowthSlugFromPost } from '@/lib/marketing/buffer-sync';
import { loadVideoStudioReport } from '@/lib/marketing/video-analytics';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/videos/posts/[id]
 * Reschedules (`due_at`) and/or edits the caption (`text`) of a scheduled
 * Buffer video post directly in Buffer (`editPost`) and mirrors locally.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: bufferPostId } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const text = typeof body.text === 'string' ? body.text.trim() : undefined;
    const dueAt =
      typeof body.due_at === 'string' && body.due_at.trim()
        ? body.due_at.trim()
        : undefined;

    if (text === undefined && dueAt === undefined) {
      return NextResponse.json(
        { error: 'Provide updated caption text and/or a new scheduled due_at time.' },
        { status: 400 }
      );
    }
    if (dueAt !== undefined && Number.isNaN(Date.parse(dueAt))) {
      return NextResponse.json({ error: 'Invalid due_at timestamp.' }, { status: 400 });
    }

    const [{ data: existing }, { data: integration }] = await Promise.all([
      ctx.supabase
        .from('buffer_posts')
        .select('buffer_post_id, text_content, due_at')
        .eq('account_id', ctx.accountId)
        .eq('buffer_post_id', bufferPostId)
        .maybeSingle(),
      ctx.supabase
        .from('buffer_integrations')
        .select('api_key_encrypted')
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
    ]);

    if (!existing) {
      return NextResponse.json({ error: 'Scheduled video post not found.' }, { status: 404 });
    }
    if (!integration?.api_key_encrypted) {
      return NextResponse.json({ error: 'Buffer integration is not connected.' }, { status: 400 });
    }

    const apiKey = decrypt(integration.api_key_encrypted as string);
    const client = createBufferClient({ apiKey });
    const updated = await client.editPost({
      postId: bufferPostId,
      text,
      dueAt,
    });

    const nextText = updated.text || text || (existing.text_content as string);
    await ctx.supabase
      .from('buffer_posts')
      .update({
        text_content: nextText.slice(0, 4000),
        due_at: updated.dueAt ?? dueAt ?? (existing.due_at as string | null),
        linked_growth_slug: extractGrowthSlugFromPost(nextText),
        synced_at: new Date().toISOString(),
      })
      .eq('account_id', ctx.accountId)
      .eq('buffer_post_id', bufferPostId);

    serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
    serverCache.invalidatePrefix(`marketing:presence:${ctx.accountId}`);
    const report = await loadVideoStudioReport(ctx.supabase, ctx.accountId);

    return NextResponse.json({ ok: true, post: updated, report });
  } catch (err) {
    if (err instanceof BufferApiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/videos/posts/[id]
 * Permanently cancels/deletes a scheduled post from Buffer (`deletePost`)
 * and removes it from `buffer_posts`.
 */
export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: bufferPostId } = await context.params;

    const [{ data: existing }, { data: integration }] = await Promise.all([
      ctx.supabase
        .from('buffer_posts')
        .select('buffer_post_id')
        .eq('account_id', ctx.accountId)
        .eq('buffer_post_id', bufferPostId)
        .maybeSingle(),
      ctx.supabase
        .from('buffer_integrations')
        .select('api_key_encrypted')
        .eq('account_id', ctx.accountId)
        .maybeSingle(),
    ]);

    if (!existing) {
      return NextResponse.json({ error: 'Video post not found.' }, { status: 404 });
    }
    if (!integration?.api_key_encrypted) {
      return NextResponse.json({ error: 'Buffer integration is not connected.' }, { status: 400 });
    }

    const apiKey = decrypt(integration.api_key_encrypted as string);
    const client = createBufferClient({ apiKey });
    await client.deletePost(bufferPostId);

    await ctx.supabase
      .from('buffer_posts')
      .delete()
      .eq('account_id', ctx.accountId)
      .eq('buffer_post_id', bufferPostId);

    serverCache.invalidatePrefix(`marketing:videos:${ctx.accountId}`);
    serverCache.invalidatePrefix(`marketing:presence:${ctx.accountId}`);
    const report = await loadVideoStudioReport(ctx.supabase, ctx.accountId);

    return NextResponse.json({ ok: true, deleted: bufferPostId, report });
  } catch (err) {
    if (err instanceof BufferApiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    return toErrorResponse(err);
  }
}
