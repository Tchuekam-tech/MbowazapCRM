import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { BufferApiError } from '@/lib/marketing/buffer-client';
import {
  refreshSingleVideoPostMetrics,
  syncBufferForAccount,
} from '@/lib/marketing/buffer-sync';
import { loadVideoStudioReport } from '@/lib/marketing/video-analytics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/videos/sync
 * Refreshes live Buffer metrics for either a single video post
 * (`{ buffer_post_id }`) or the entire Buffer workspace, updating
 * daily time-series snapshots for Video Studio trend charts.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');
    const body = await request.json().catch(() => ({}));
    const singlePostId =
      body && typeof body === 'object' && typeof body.buffer_post_id === 'string'
        ? body.buffer_post_id.trim()
        : '';

    if (singlePostId) {
      const result = await refreshSingleVideoPostMetrics(
        ctx.supabase,
        ctx.accountId,
        singlePostId
      );
      const report = await loadVideoStudioReport(ctx.supabase, ctx.accountId);
      return NextResponse.json({ ok: true, single: result, report });
    }

    const sync = await syncBufferForAccount(ctx.supabase, ctx.accountId);
    const report = await loadVideoStudioReport(ctx.supabase, ctx.accountId);
    return NextResponse.json({ ok: true, sync, report });
  } catch (err) {
    if (err instanceof BufferApiError) {
      const status =
        err.code === 'unauthorized'
          ? 400
          : err.code === 'rate_limited'
            ? 429
            : err.code === 'timeout'
              ? 504
              : 502;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    return toErrorResponse(err);
  }
}
