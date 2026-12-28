import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { loadVideoStudioReport } from '@/lib/marketing/video-analytics';

export const dynamic = 'force-dynamic';

/**
 * GET /api/videos — loads the complete Video Studio state:
 * Buffer connection, channels, video performance KPIs, daily trend
 * series, platform breakdown, top videos, scheduled queue, uploaded
 * video assets, and Growth Links + Promo Coupons for 1-click CTAs.
 */
export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const [report, linksRes, couponsRes] = await Promise.all([
      loadVideoStudioReport(ctx.supabase, ctx.accountId),
      ctx.supabase
        .from('growth_links')
        .select('*')
        .eq('account_id', ctx.accountId)
        .eq('is_active', true)
        .order('clicks_count', { ascending: false })
        .limit(12),
      ctx.supabase
        .from('promo_coupons')
        .select('*')
        .eq('account_id', ctx.accountId)
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(12),
    ]);

    return NextResponse.json({
      report,
      links: linksRes.data ?? [],
      coupons: couponsRes.data ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
