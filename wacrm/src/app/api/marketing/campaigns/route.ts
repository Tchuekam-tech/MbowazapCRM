import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { evaluateAccountSegment } from '@/lib/marketing/lead-scoring';
import {
  evaluateAbWinner,
  lintWhatsAppCopy,
  renderPersonalizedCopy,
} from '@/lib/marketing/copywriter';
import { loadTransport } from '@/lib/whatsapp/transport';
import { findOrCreateConversation } from '@/lib/whatsapp/inbound/conversations';
import { mapWithConcurrency } from '@/lib/server/concurrency';
import { isContactOptedOut } from '@/lib/contacts/opt-out';
import type { AbCampaignVariant, SegmentRules } from '@/types/marketing';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** The reason most failed sends share, for one readable message. */
function mostCommon(reasons: string[]): string | null {
  const counts = new Map<string, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const { data, error } = await ctx.supabase
      .from('ab_campaigns')
      .select('*, variants:ab_campaign_variants(*)')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const campaigns = (data ?? []).map((c: Record<string, unknown>) => {
      const variants = Array.isArray(c.variants)
        ? [...(c.variants as AbCampaignVariant[])].sort((a, b) =>
            a.variant_key.localeCompare(b.variant_key)
          )
        : [];
      const vA = variants.find((v) => v.variant_key === 'A');
      const vB = variants.find((v) => v.variant_key === 'B');
      const verdict =
        vA && vB
          ? evaluateAbWinner(
              vA,
              vB,
              (c.winner_metric as 'reply_rate' | 'read_rate' | 'conversion_rate') || 'reply_rate'
            )
          : null;
      return { ...c, variants, verdict };
    });

    return NextResponse.json({ campaigns });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');
    const body = await request.json();

    // Launch or Promote-Winner action on an existing campaign
    if (body.action === 'launch' || body.action === 'promote_winner') {
      const campaignId = typeof body.campaign_id === 'string' ? body.campaign_id : '';
      if (!campaignId) {
        return NextResponse.json({ error: 'campaign_id is required' }, { status: 400 });
      }

      const { data: campaign } = await ctx.supabase
        .from('ab_campaigns')
        .select('*, variants:ab_campaign_variants(*)')
        .eq('id', campaignId)
        .eq('account_id', ctx.accountId)
        .maybeSingle();

      if (!campaign) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      }

      const variants = (campaign.variants ?? []) as AbCampaignVariant[];
      const variantA = variants.find((v) => v.variant_key === 'A');
      const variantB = variants.find((v) => v.variant_key === 'B');
      if (!variantA || !variantB) {
        return NextResponse.json({ error: 'Campaign requires both Variant A and B' }, { status: 400 });
      }

      const transport = await loadTransport(ctx.supabase, ctx.accountId);
      const concurrency = transport.provider === 'meta' ? 5 : 1;

      const failures: string[] = [];
      // Helper to deliver a single contact with a chosen variant. The row
      // is claimed before anything goes out, so a double click or a second
      // teammate can never message the same person twice.
      const deliverOne = async (
        contact: { id: string; phone: string; wa_lid?: string | null; name?: string | null; company?: string | null; email?: string | null },
        variant: AbCampaignVariant,
        recipientRowId: string,
        couponCode: string | null
      ): Promise<boolean> => {
        const { data: claimed } = await ctx.supabase
          .from('ab_campaign_recipients')
          .update({
            variant_id: variant.id,
            variant_key: variant.variant_key,
            status: 'sent',
            sent_at: new Date().toISOString(),
            error_message: null,
          })
          .eq('id', recipientRowId)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle();
        if (!claimed) return false;

        try {
          // A long campaign gives people time to opt out after it was planned.
          if (await isContactOptedOut(ctx.supabase, contact.id)) {
            throw new Error('Contact has opted out');
          }
          const target = transport.resolveTarget(contact);
          if (!target) throw new Error('No valid WhatsApp recipient');

          const opened = await findOrCreateConversation(
            ctx.supabase,
            ctx.accountId,
            ctx.userId,
            contact.id
          );
          if (!opened) throw new Error('Could not open conversation');

          const text = renderPersonalizedCopy(variant.body_text, contact, couponCode);
          const sent =
            variant.template_name && transport.provider === 'meta'
              ? await transport.sendTemplate({
                  to: target.target,
                  templateName: variant.template_name,
                  language: variant.template_language || 'en_US',
                  contentText: text,
                  params: [],
                  origin: 'automation',
                  conversationId: opened.conversation.id,
                })
              : await transport.sendText({
                  to: target.target,
                  text,
                  origin: 'automation',
                  conversationId: opened.conversation.id,
                });

          const nowIso = new Date().toISOString();
          const [{ error: messageError }] = await Promise.all([
            ctx.supabase.from('messages').insert({
              conversation_id: opened.conversation.id,
              sender_type: 'bot',
              content_type: 'text',
              content_text: text,
              message_id: sent.messageId,
              status: 'sent',
            }),
            ctx.supabase
              .from('ab_campaign_recipients')
              .update({ whatsapp_message_id: sent.messageId })
              .eq('id', recipientRowId),
            ctx.supabase
              .from('conversations')
              .update({ last_message_text: text, last_message_at: nowIso, updated_at: nowIso })
              .eq('id', opened.conversation.id),
          ]);
          // It went out: a missing copy in the inbox is not a failed send.
          if (messageError) {
            console.error('[ab-campaign] sent but not stored:', messageError.message);
          }
          return true;
        } catch (err) {
          await ctx.supabase
            .from('ab_campaign_recipients')
            .update({
              status: 'failed',
              sent_at: null,
              error_message: (err instanceof Error ? err.message : String(err)).slice(0, 400),
            })
            .eq('id', recipientRowId);
          failures.push(err instanceof Error ? err.message : String(err));
          return false;
        }
      };

      // Counted from the recipients, so simultaneous runs cannot overwrite
      // each other's number.
      const saveSentCount = async (variant: AbCampaignVariant) => {
        const { count, error } = await ctx.supabase
          .from('ab_campaign_recipients')
          .select('id', { count: 'exact', head: true })
          .eq('campaign_id', campaignId)
          .eq('variant_key', variant.variant_key)
          .not('sent_at', 'is', null);
        if (error || count === null) return;
        await ctx.supabase
          .from('ab_campaign_variants')
          .update({ sent_count: count })
          .eq('id', variant.id);
      };

      if (body.action === 'promote_winner') {
        const requestedWinner = body.winner === 'A' || body.winner === 'B' ? body.winner : null;
        const autoVerdict = evaluateAbWinner(variantA, variantB, campaign.winner_metric);
        const winnerKey = requestedWinner ?? autoVerdict.winner ?? 'A';
        const winnerVariant = winnerKey === 'A' ? variantA : variantB;

        // The first promotion decides the winner. Promoting the same one
        // again only reaches people an interrupted run left out.
        const { data: promoted, error: promoteError } = await ctx.supabase
          .from('ab_campaigns')
          .update({
            winner_variant: winnerKey,
            status: 'completed',
            completed_at: new Date().toISOString(),
          })
          .eq('id', campaignId)
          .eq('account_id', ctx.accountId)
          .in('status', ['running', 'evaluating', 'completed'])
          .or(`winner_variant.is.null,winner_variant.eq.${winnerKey}`)
          .select('id')
          .maybeSingle();
        if (promoteError) {
          return NextResponse.json({ error: promoteError.message }, { status: 500 });
        }
        if (!promoted) {
          return NextResponse.json(
            { error: 'Launch the campaign first; a winner can only be promoted once' },
            { status: 409 }
          );
        }

        const { data: holdoutRows } = await ctx.supabase
          .from('ab_campaign_recipients')
          .select('id, contact_id, contact:contacts(id, phone, wa_lid, name, company, email)')
          .eq('campaign_id', campaignId)
          .eq('variant_key', 'holdout')
          .eq('status', 'pending');

        let couponCode: string | null = null;
        if (winnerVariant.coupon_id) {
          const { data: cp } = await ctx.supabase
            .from('promo_coupons')
            .select('code')
            .eq('id', winnerVariant.coupon_id)
            .maybeSingle();
          couponCode = cp?.code ?? null;
        }

        const holdouts = (holdoutRows ?? []) as unknown as Array<{
          id: string;
          contact:
            | { id: string; phone: string; wa_lid?: string | null; name?: string | null; company?: string | null; email?: string | null }
            | Array<{ id: string; phone: string; wa_lid?: string | null; name?: string | null; company?: string | null; email?: string | null }>;
        }>;

        let sentHoldout = 0;
        const outcomes = await mapWithConcurrency(holdouts, concurrency, async (row) => {
          const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
          if (!contact) return false;
          return deliverOne(contact, winnerVariant, row.id, couponCode);
        });
        sentHoldout = outcomes.filter(Boolean).length;

        await saveSentCount(winnerVariant);

        return NextResponse.json({
          ok: true,
          winner: winnerKey,
          sentHoldout,
          failed: failures.length,
          failureReason: mostCommon(failures),
        });
      }

      // Launch A/B test pass — atomically claim draft -> running to prevent double launch
      const { data: claimedLaunch } = await ctx.supabase
        .from('ab_campaigns')
        .update({ status: 'running', started_at: new Date().toISOString() })
        .eq('id', campaignId)
        .eq('account_id', ctx.accountId)
        .eq('status', 'draft')
        .select('id')
        .maybeSingle();
      if (!claimedLaunch) {
        return NextResponse.json(
          { error: 'Campaign has already been launched or completed' },
          { status: 409 }
        );
      }

      const backToDraft = () =>
        ctx.supabase
          .from('ab_campaigns')
          .update({ status: 'draft', started_at: null })
          .eq('id', campaignId);

      let contactIds: string[] = [];
      try {
        if (campaign.segment_id) {
          const { data: seg } = await ctx.supabase
            .from('marketing_segments')
            .select('rules')
            .eq('id', campaign.segment_id)
            .eq('account_id', ctx.accountId)
            .maybeSingle();
          if (seg) {
            const evalRes = await evaluateAccountSegment(
              ctx.supabase,
              ctx.accountId,
              (seg.rules as SegmentRules) || {}
            );
            contactIds = evalRes.contactIds;
          }
        } else {
          // Default audience still excludes opted-out contacts via segment evaluator
          const evalRes = await evaluateAccountSegment(ctx.supabase, ctx.accountId, {});
          contactIds = evalRes.contactIds.slice(0, 200);
        }
      } catch (err) {
        // Nobody was contacted yet, so the campaign can be launched again.
        await backToDraft();
        throw err;
      }

      if (contactIds.length === 0) {
        await backToDraft();
        return NextResponse.json(
          { error: 'No contacts match the target audience' },
          { status: 400 }
        );
      }

      // Deterministic Fisher-Yates shuffle for unbiased A/B split
      const shuffled = [...contactIds.slice(0, 200)];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }

      const holdoutPct = Number(campaign.holdout_percent ?? 0);
      const splitRatio = Number(campaign.split_ratio ?? 50);
      const testCount = Math.max(
        Math.min(2, shuffled.length),
        Math.round((shuffled.length * (100 - holdoutPct)) / 100)
      );
      const rawCountA = Math.max(1, Math.round((testCount * splitRatio) / 100));
      const countA = testCount >= 2 ? Math.min(testCount - 1, rawCountA) : rawCountA;

      const planRows = shuffled.map((cid, idx) => {
        if (idx < countA) {
          return {
            campaign_id: campaignId,
            variant_id: variantA.id,
            account_id: ctx.accountId,
            contact_id: cid,
            variant_key: 'A' as const,
            status: 'pending' as const,
          };
        }
        if (idx < testCount) {
          return {
            campaign_id: campaignId,
            variant_id: variantB.id,
            account_id: ctx.accountId,
            contact_id: cid,
            variant_key: 'B' as const,
            status: 'pending' as const,
          };
        }
        return {
          campaign_id: campaignId,
          variant_id: null,
          account_id: ctx.accountId,
          contact_id: cid,
          variant_key: 'holdout' as const,
          status: 'pending' as const,
        };
      });

      const { data: insertedRecips, error: recErr } = await ctx.supabase
        .from('ab_campaign_recipients')
        .upsert(planRows, { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true })
        .select('id, contact_id, variant_key');

      if (recErr) {
        await backToDraft();
        return NextResponse.json({ error: recErr.message }, { status: 500 });
      }

      const testRecipients = (insertedRecips ?? []).filter(
        (r) => r.variant_key === 'A' || r.variant_key === 'B'
      );

      const { data: contactRows } = await ctx.supabase
        .from('contacts')
        .select('id, phone, wa_lid, name, company, email')
        .in(
          'id',
          testRecipients.map((r) => r.contact_id)
        );
      const contactById = new Map(
        (contactRows ?? []).map((c) => [c.id as string, c])
      );

      const [cpA, cpB] = await Promise.all([
        variantA.coupon_id
          ? ctx.supabase.from('promo_coupons').select('code').eq('id', variantA.coupon_id).maybeSingle()
          : Promise.resolve({ data: null }),
        variantB.coupon_id
          ? ctx.supabase.from('promo_coupons').select('code').eq('id', variantB.coupon_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      let sentA = 0;
      let sentB = 0;
      await mapWithConcurrency(testRecipients, concurrency, async (rec) => {
        const contact = contactById.get(rec.contact_id);
        if (!contact) return;
        const isA = rec.variant_key === 'A';
        const ok = await deliverOne(
          contact,
          isA ? variantA : variantB,
          rec.id,
          isA ? cpA.data?.code ?? null : cpB.data?.code ?? null
        );
        if (ok) {
          if (isA) sentA += 1;
          else sentB += 1;
        }
      });

      const hasHoldout = shuffled.length > testCount;
      await Promise.all([
        saveSentCount(variantA),
        saveSentCount(variantB),
        ctx.supabase
          .from('ab_campaigns')
          .update({
            status: hasHoldout ? 'evaluating' : 'completed',
            completed_at: hasHoldout ? null : new Date().toISOString(),
          })
          .eq('id', campaignId)
          // A winner promoted meanwhile has already closed it.
          .eq('status', 'running'),
      ]);

      return NextResponse.json({
        ok: true,
        sentA,
        sentB,
        holdoutQueued: Math.max(0, shuffled.length - testCount),
        failed: failures.length,
        failureReason: mostCommon(failures),
      });
    }

    // Create a new A/B split-test campaign
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const bodyA = typeof body.variant_a?.body_text === 'string' ? body.variant_a.body_text.trim() : '';
    const bodyB = typeof body.variant_b?.body_text === 'string' ? body.variant_b.body_text.trim() : '';

    if (!name || !bodyA || !bodyB) {
      return NextResponse.json(
        { error: 'Campaign name, Variant A copy, and Variant B copy are required' },
        { status: 400 }
      );
    }

    const rawSplit = Number(body.split_ratio ?? 50);
    const rawHoldout = Number(body.holdout_percent ?? 0);
    const splitRatio = Number.isFinite(rawSplit)
      ? Math.max(10, Math.min(90, Math.round(rawSplit)))
      : 50;
    const holdoutPercent = Number.isFinite(rawHoldout)
      ? Math.max(0, Math.min(80, Math.round(rawHoldout)))
      : 0;

    const { data: created, error: cErr } = await ctx.supabase
      .from('ab_campaigns')
      .insert({
        account_id: ctx.accountId,
        user_id: ctx.userId,
        name,
        goal: typeof body.goal === 'string' ? body.goal : 'promotion',
        segment_id: typeof body.segment_id === 'string' && body.segment_id ? body.segment_id : null,
        status: 'draft',
        split_ratio: splitRatio,
        holdout_percent: holdoutPercent,
        winner_metric: ['reply_rate', 'read_rate', 'conversion_rate'].includes(body.winner_metric)
          ? body.winner_metric
          : 'reply_rate',
      })
      .select()
      .single();

    if (cErr || !created) {
      return NextResponse.json({ error: cErr?.message || 'Failed to create campaign' }, { status: 500 });
    }

    const compA = lintWhatsAppCopy(bodyA);
    const compB = lintWhatsAppCopy(bodyB);

    const { data: savedVariants, error: vErr } = await ctx.supabase
      .from('ab_campaign_variants')
      .insert([
        {
          campaign_id: created.id,
          account_id: ctx.accountId,
          variant_key: 'A',
          label: typeof body.variant_a?.label === 'string' ? body.variant_a.label.trim() || 'Variant A' : 'Variant A',
          body_text: bodyA,
          template_name: body.variant_a?.template_name || null,
          template_language: body.variant_a?.template_language || null,
          coupon_id: body.variant_a?.coupon_id || null,
          compliance_score: compA.score,
        },
        {
          campaign_id: created.id,
          account_id: ctx.accountId,
          variant_key: 'B',
          label: typeof body.variant_b?.label === 'string' ? body.variant_b.label.trim() || 'Variant B' : 'Variant B',
          body_text: bodyB,
          template_name: body.variant_b?.template_name || null,
          template_language: body.variant_b?.template_language || null,
          coupon_id: body.variant_b?.coupon_id || null,
          compliance_score: compB.score,
        },
      ])
      .select();

    if (vErr) {
      await ctx.supabase.from('ab_campaigns').delete().eq('id', created.id);
      return NextResponse.json({ error: vErr.message }, { status: 500 });
    }

    return NextResponse.json(
      { campaign: { ...created, variants: savedVariants ?? [] } },
      { status: 201 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');
    const id = request.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

    const { error } = await ctx.supabase
      .from('ab_campaigns')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
