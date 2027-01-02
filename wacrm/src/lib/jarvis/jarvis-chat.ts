// ============================================================
// Interactive Jarvis Command Console Chat & Campaign Orchestrator
//
// Gives the business owner a direct 24/7 executive interface to:
//   - Ask questions across their CRM + Marketing + Buffer + KB
//   - Paste raw contact tables / CSVs / numbers and launch real,
//     human-paced personalized WhatsApp outreach campaigns
//   - Pause, edit personalization templates, resume, cancel, and
//     inspect real live campaign progress with zero hallucinations
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { retrieveKnowledge } from '@/lib/ai/knowledge';
import { hasMinRole, type AccountRole } from '@/lib/auth/roles';
import { hasServiceRoleKey, supabaseAdmin } from '@/lib/flows/admin-client';
import type { ChatMessage } from '@/lib/ai/types';
import {
  analyzeAccountEcosystem,
  buildDeterministicObservations,
} from './ecosystem-analyzer';
import {
  compileCompanyProfileMarkdown,
  loadCompanyProfile,
} from './knowledge-ingestor';
import {
  buildDeterministicProposals,
  loadJarvisConfig,
  saveJarvisConfig,
} from './autonomous-engine';
import {
  extractTemplateFromPrompt,
  normalizeAndPersonalizeTemplate,
  parseDelayTimingFromText,
  parseRawContactList,
  type ParsedCampaignContact,
} from './campaign-parser';
import {
  checkWhatsAppSendReadiness,
  createJarvisCampaign,
  listJarvisCampaigns,
  processActiveJarvisCampaigns,
  updateJarvisCampaign,
} from './campaign-engine';
import type {
  JarvisActionRecord,
  JarvisCampaignRecord,
  JarvisChatMessage,
} from '@/types/jarvis';

interface PendingCampaignDraftMeta {
  pendingTemplate?: string;
  minDelaySeconds?: number;
  maxDelaySeconds?: number;
  personalizeWithName?: boolean;
}

/**
 * Resolves CRM contacts when the user targets an existing CRM segment/tier
 * (e.g. "all warm leads", "all hot leads", "new contacts in last 24h", "all contacts").
 */
async function resolveCrmAudienceFromPrompt(
  db: SupabaseClient,
  accountId: string,
  text: string,
  defaultCountryCode?: string | null
): Promise<ParsedCampaignContact[]> {
  const lower = text.toLowerCase();
  const wantsHot = /\b(all\s+hot\s+leads?|hot\s+leads?|prospects?\s+chauds?)\b/i.test(lower);
  const wantsWarm = /\b(all\s+warm\s+leads?|warm\s+leads?|prospects?\s+ti[eè]des?)\b/i.test(lower);
  const wantsNew24h = /\b(new\s+(?:leads?|contacts?)|nouveaux?\s+(?:contacts?|prospects?)|last\s+24\s*h)\b/i.test(lower);
  const wantsAllExisting =
    /\b(all\s+(?:my\s+|our\s+|crm\s+)?(?:contacts?|leads?)|tous\s+(?:mes\s+|nos\s+)?(?:contacts?|prospects?))\b/i.test(
      lower
    ) && !/\b(all\s+this\s+contacts?|all\s+these\s+contacts?|ces\s+contacts?)\b/i.test(lower);

  if (!wantsHot && !wantsWarm && !wantsNew24h && !wantsAllExisting) {
    return [];
  }

  let contactIdsFilter: string[] | null = null;
  if (wantsHot || wantsWarm) {
    const tiers: string[] = [];
    if (wantsHot) tiers.push('hot');
    if (wantsWarm) tiers.push('warm');
    const { data: scored } = await db
      .from('contact_lead_scores')
      .select('contact_id')
      .eq('account_id', accountId)
      .in('tier', tiers)
      .limit(500);
    contactIdsFilter = (scored ?? []).map((s) => s.contact_id as string);
    if (contactIdsFilter.length === 0) return [];
  }

  let query = db
    .from('contacts')
    .select('name, phone, company')
    .eq('account_id', accountId)
    .not('phone', 'is', null)
    .neq('phone', '')
    .order('created_at', { ascending: false })
    .limit(300);

  if (contactIdsFilter) {
    query = query.in('id', contactIdsFilter);
  } else if (wantsNew24h) {
    query = query.gte('created_at', new Date(Date.now() - 86_400_000).toISOString());
  }

  const { data: rows } = await query;
  if (!rows || rows.length === 0) return [];

  const formattedLines = rows
    .map((r) => `${String(r.name || '').replace(/\t/g, ' ')}\t+${String(r.phone || '').replace(/^\+/, '')}`)
    .join('\n');

  return parseRawContactList(formattedLines, { defaultCountryCode }).contacts;
}

function compactMessageForLlmHistory(content: string): string {
  if (content.length <= 1400) return content;
  return `${content.slice(0, 650)}\n\n...[Large contact/message payload (${content.length} chars) truncated for context window]...\n\n${content.slice(-350)}`;
}

function detectUserCampaignIntent(
  message: string,
  hasExtractedContacts: boolean,
  extractedTemplate: string | null,
  activeOrDraftCampaign: JarvisCampaignRecord | null
): {
  intent:
    | 'create_campaign'
    | 'save_template_await_contacts'
    | 'start_or_resume_campaign'
    | 'pause_campaign'
    | 'cancel_campaign'
    | 'update_campaign'
    | 'campaign_status'
    | 'enable_autonomy'
    | 'none';
  wantsPersonalizeByName: boolean;
  wantsImmediateStart: boolean;
} {
  const lower = message.toLowerCase().trim();

  const wantsPersonalizeByName =
    /\b(personali[sz]e[d]?|personnalis[eé][es]?|with\s+their\s+name|recipient['’]?s?\s+name|contact['’]?s?\s+name|avec\s+leur\s+nom|instead\s+of\s+bonjour|au\s+lieu\s+de\s+bonjour|\{\{\s*(?:name|first_name)\s*\}\})/i.test(
      message
    );

  // Explicit cancel
  if (
    activeOrDraftCampaign &&
    /\b(cancel\s+(?:the\s+)?campa[ig]+n[e]?|abort\s+campa[ig]+n|annule[rz]?\s+(?:la\s+)?campagne|delete\s+campa[ig]+n)\b/i.test(
      lower
    )
  ) {
    return { intent: 'cancel_campaign', wantsPersonalizeByName, wantsImmediateStart: false };
  }

  // Explicit pause / stop
  if (
    activeOrDraftCampaign &&
    activeOrDraftCampaign.status === 'running' &&
    /^(pause|stop|hold|wait|arr[eê]te[rz]?|mets?\s+en\s+pause)\b/i.test(lower)
  ) {
    return { intent: 'pause_campaign', wantsPersonalizeByName, wantsImmediateStart: false };
  }

  // Mid-campaign or draft personalization / template / timing modification
  if (
    activeOrDraftCampaign &&
    !hasExtractedContacts &&
    (wantsPersonalizeByName ||
      /\b(instead\s+of|change\s+(?:the\s+)?(?:message|template|opening|greeting)|replace\s+bonjour|modify\s+(?:the\s+)?(?:template|message)|update\s+(?:the\s+)?(?:template|message)|remplace[rz]?\s+bonjour)\b/i.test(
        lower
      ))
  ) {
    return { intent: 'update_campaign', wantsPersonalizeByName: true, wantsImmediateStart: false };
  }

  // Explicit confirmation to start / resume ("Done go ahead", "Yes start the campagne", "go ahead", "launch", "vas-y", "lance")
  if (
    activeOrDraftCampaign &&
    (activeOrDraftCampaign.status === 'draft' || activeOrDraftCampaign.status === 'paused') &&
    !hasExtractedContacts &&
    /\b(go\s+ahead|start(?:\s+the)?\s+campa[ig]*n?[e]?|start\s+it|start\s+now|launch|resume|continue|proceed|send\s+it|send\s+them|yes\s+start|done\s+go\s+ahead|vas[- ]?y|lance[rz]?|d[eé]marre[rz]?|c['’]?est\s+bon\s+lance)\b/i.test(
      lower
    )
  ) {
    return {
      intent: 'start_or_resume_campaign',
      wantsPersonalizeByName,
      wantsImmediateStart: true,
    };
  }

  // Contacts were provided in this turn -> create (and optionally start) campaign!
  if (hasExtractedContacts) {
    const wantsImmediateStart =
      /\b(send\s+now|start\s+now|launch\s+now|go\s+ahead|imm[eé]diatement|maintenant)\b/i.test(
        lower
      );
    return {
      intent: 'create_campaign',
      wantsPersonalizeByName,
      wantsImmediateStart,
    };
  }

  // User provided a campaign outreach prompt + base template, awaiting contact list
  if (
    extractedTemplate &&
    /\b(send|campa[ig]+n[e]?|contacts?|outreach|broadcast|message\s+to\s+all|envoyer|campagne|tous\s+ces\s+contacts)\b/i.test(
      lower
    )
  ) {
    return {
      intent: 'save_template_await_contacts',
      wantsPersonalizeByName: true,
      wantsImmediateStart: false,
    };
  }

  // Status check ("Am are done ?", "Okay am waiting", "there is no message sent", "how many sent", "where are the messages")
  if (
    activeOrDraftCampaign &&
    (/\b(are\s+we\s+done|am\s+are\s+done|is\s+it\s+done|finished|completed|status|progress|waiting|how\s+many\s+sent|not\s+seeing\s+anything|no\s+message\s+is\s+sent|no\s+thread|avancement|termin[eé])\b/i.test(
      lower
    ) ||
      lower === 'done?' ||
      lower === 'status?')
  ) {
    return { intent: 'campaign_status', wantsPersonalizeByName, wantsImmediateStart: false };
  }

  // User asking Jarvis to enable 24/7 autonomous mode directly in chat
  if (
    /\b(enable\s+jarvis\s+24\/7|set\s+(?:autonomy|mode)\s+to\s+(?:full\s+)?autonom|switch\s+to\s+autonom|active[rz]?\s+jarvis\s+24\/7)\b/i.test(
      lower
    )
  ) {
    return { intent: 'enable_autonomy', wantsPersonalizeByName, wantsImmediateStart: false };
  }

  return { intent: 'none', wantsPersonalizeByName, wantsImmediateStart: false };
}

export async function handleJarvisCommandMessage(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  role: AccountRole,
  rawMessage: string
): Promise<{
  userMessage: JarvisChatMessage;
  assistantMessage: JarvisChatMessage;
  proposedActions: JarvisActionRecord[];
  campaigns?: JarvisCampaignRecord[];
}> {
  // Support large contact pastes (up to 32,000 chars ~ 500+ rows) without truncation
  const message = rawMessage.trim().slice(0, 32_000);
  if (!message) throw new Error('Message cannot be empty');

  const workDb = hasServiceRoleKey() ? supabaseAdmin() : db;

  const { data: userRow, error: userErr } = await db
    .from('jarvis_chat_messages')
    .insert({
      account_id: accountId,
      user_id: userId,
      role: 'user',
      content: message,
    })
    .select('*')
    .single();
  if (userErr || !userRow) {
    throw new Error(userErr?.message || 'Failed to persist message');
  }

  // Advance any due running campaign step before reading status so progress is fresh
  await processActiveJarvisCampaigns(workDb, {
    accountId,
    maxRuntimeMs: 0,
    allowSleepBetweenSends: false,
  }).catch(() => null);

  const [
    initialConfig,
    profile,
    snapshot,
    historyRes,
    recentActionsRes,
    waReadiness,
    existingCampaigns,
  ] = await Promise.all([
    loadJarvisConfig(db, accountId),
    loadCompanyProfile(db, accountId),
    analyzeAccountEcosystem(db, accountId),
    db
      .from('jarvis_chat_messages')
      .select('role, content, metadata, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(14),
    db
      .from('jarvis_actions')
      .select('title, status, action_type, created_at, error_message')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(8),
    checkWhatsAppSendReadiness(workDb, accountId),
    listJarvisCampaigns(workDb, accountId, 8),
  ]);

  let config = initialConfig;
  const historyChronological = [...(historyRes.data ?? [])].reverse() as Array<{
    role: 'user' | 'assistant';
    content: string;
    metadata?: Record<string, unknown>;
  }>;

  // Recover any pending template / timing saved in recent conversation history
  let historyPendingDraft: PendingCampaignDraftMeta = {};
  for (const h of historyChronological) {
    const meta = h.metadata as PendingCampaignDraftMeta | undefined;
    if (meta?.pendingTemplate) {
      historyPendingDraft = { ...historyPendingDraft, ...meta };
    } else if (h.role === 'user') {
      const prevTpl = extractTemplateFromPrompt(h.content, { personalizeWithName: true });
      const prevTiming = parseDelayTimingFromText(h.content);
      if (prevTpl && h.content !== message) {
        historyPendingDraft.pendingTemplate = prevTpl;
      }
      if (prevTiming.explicit && h.content !== message) {
        historyPendingDraft.minDelaySeconds = prevTiming.minDelaySeconds;
        historyPendingDraft.maxDelaySeconds = prevTiming.maxDelaySeconds;
      }
    }
  }

  // Parse contacts & template from the current user message
  const parsedPastedList = parseRawContactList(message, {
    defaultCountryCode: waReadiness.defaultCountryCode,
  });
  let targetContacts = parsedPastedList.contacts;
  if (targetContacts.length === 0) {
    targetContacts = await resolveCrmAudienceFromPrompt(
      workDb,
      accountId,
      message,
      waReadiness.defaultCountryCode
    );
  }

  const currentTiming = parseDelayTimingFromText(message);
  const currentExtractedTemplate =
    parsedPastedList.contacts.length >= 3 && !/bonjour|bonsoir|hello|hi\s/i.test(message.slice(0, 120))
      ? null
      : extractTemplateFromPrompt(message, { personalizeWithName: true });

  const activeOrDraftCampaign =
    existingCampaigns.find((c) => c.status === 'running') ??
    existingCampaigns.find((c) => c.status === 'paused') ??
    existingCampaigns.find((c) => c.status === 'draft') ??
    existingCampaigns[0] ??
    null;

  const detected = detectUserCampaignIntent(
    message,
    targetContacts.length > 0,
    currentExtractedTemplate,
    activeOrDraftCampaign
  );

  // Execute REAL deterministic campaign operations BEFORE generating the reply
  let executedToolSummary: Record<string, unknown> | null = null;
  const assistantMetadata: Record<string, unknown> = {
    healthScore: snapshot.healthScore,
  };

  if (detected.intent === 'enable_autonomy') {
    try {
      // Same bar as Settings: `workDb` bypasses RLS, so a chat message must
      // not be a way around it.
      if (!hasMinRole(role, 'admin')) {
        throw new Error('Only an admin or the owner of this workspace can turn on autonomous mode');
      }
      config = await saveJarvisConfig(workDb, accountId, userId, {
        is_enabled: true,
        autonomy_mode: 'autonomous',
      });
      executedToolSummary = {
        tool: 'enable_autonomy',
        success: true,
        jarvis24x7Enabled: config.is_enabled,
        autonomyMode: config.autonomy_mode,
      };
    } catch (err) {
      executedToolSummary = {
        tool: 'enable_autonomy',
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  } else if (detected.intent === 'save_template_await_contacts' && currentExtractedTemplate) {
    assistantMetadata.pendingTemplate = currentExtractedTemplate;
    assistantMetadata.minDelaySeconds = currentTiming.minDelaySeconds;
    assistantMetadata.maxDelaySeconds = currentTiming.maxDelaySeconds;
    assistantMetadata.personalizeWithName = true;

    const preview = normalizeAndPersonalizeTemplate(currentExtractedTemplate, {
      personalizeWithName: true,
    });
    executedToolSummary = {
      tool: 'save_campaign_template_draft',
      status: 'awaiting_contacts',
      adaptedTemplateWithPlaceholder: preview,
      sampleRenderedForHotelLeBest: preview.replace(/\{\{\s*name\s*\}\}/gi, 'Hôtel Le Best'),
      minDelaySeconds: currentTiming.minDelaySeconds,
      maxDelaySeconds: currentTiming.maxDelaySeconds,
      whatsAppReady: waReadiness.ready,
      whatsAppStatusNote: waReadiness.reason ?? 'Connected and ready',
      instructionToAssistant:
        'Show the adapted template preview with {{name}}, confirm the random delay range, and ask the user to paste their contact list (names + phone numbers) or specify a CRM segment.',
    };
  } else if (detected.intent === 'create_campaign') {
    const chosenTemplate =
      currentExtractedTemplate ||
      historyPendingDraft.pendingTemplate ||
      activeOrDraftCampaign?.message_template ||
      '';

    const minDelay = currentTiming.explicit
      ? currentTiming.minDelaySeconds
      : (historyPendingDraft.minDelaySeconds ?? 5);
    const maxDelay = currentTiming.explicit
      ? currentTiming.maxDelaySeconds
      : (historyPendingDraft.maxDelaySeconds ?? 20);

    if (!chosenTemplate) {
      executedToolSummary = {
        tool: 'parse_contacts_without_template',
        validContactsParsed: targetContacts.length,
        skippedWithoutValidPhone: parsedPastedList.skippedInvalid.length,
        skippedDetails: parsedPastedList.skippedInvalid.slice(0, 10),
        sampleContacts: targetContacts.slice(0, 5),
        instructionToAssistant:
          'Tell the user the exact number of valid contacts parsed vs skipped, and ask them to provide the message template they want to send.',
      };
    } else {
      const shouldAutoStart =
        waReadiness.ready &&
        (config.autonomy_mode === 'autonomous' || detected.wantsImmediateStart);

      const created = await createJarvisCampaign(workDb, {
        accountId,
        userId,
        name: `Personalized Outreach (${targetContacts.length} contacts)`,
        messageTemplate: chosenTemplate,
        contacts: targetContacts,
        skippedInvalid: parsedPastedList.skippedInvalid,
        minDelaySeconds: minDelay,
        maxDelaySeconds: maxDelay,
        autoStart: shouldAutoStart,
        personalizeWithName: true,
      });

      let firstStepResult = null;
      if (created.status === 'running') {
        firstStepResult = await processActiveJarvisCampaigns(workDb, {
          accountId,
          campaignId: created.id,
          maxRuntimeMs: 0,
          allowSleepBetweenSends: false,
        }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
      }

      const refreshed =
        (await listJarvisCampaigns(workDb, accountId, 5)).find((c) => c.id === created.id) ??
        created;

      assistantMetadata.campaignId = refreshed.id;
      executedToolSummary = {
        tool: 'create_campaign',
        campaignId: refreshed.id,
        status: refreshed.status,
        totalValidRecipients: refreshed.total_recipients,
        skippedInvalidCount: refreshed.skipped_invalid_count,
        skippedInvalidContacts: refreshed.skipped_details.slice(0, 10),
        duplicatesRemoved: parsedPastedList.duplicatesCount,
        sentSoFar: refreshed.sent_count,
        failedSoFar: refreshed.failed_count,
        pendingRemaining: refreshed.pending_count ?? refreshed.total_recipients - refreshed.sent_count,
        minDelaySeconds: refreshed.min_delay_seconds,
        maxDelaySeconds: refreshed.max_delay_seconds,
        samplePersonalizedPreview: refreshed.sample_preview,
        whatsAppReady: waReadiness.ready,
        whatsAppIssue: waReadiness.reason ?? null,
        firstStepResult,
        estimatedMinutes: Math.max(
          1,
          Math.round(
            (refreshed.total_recipients * ((refreshed.min_delay_seconds + refreshed.max_delay_seconds) / 2)) /
              60
          )
        ),
        instructionToAssistant:
          refreshed.status === 'running'
            ? 'Confirm the campaign is ACTUALLY RUNNING in the database right now, state the exact valid recipient count, skipped unverified count (list their names), random delay window, show the personalized sample message, and mention how many messages were already dispatched in step 1.'
            : !waReadiness.ready
              ? `Explain that the campaign was saved as DRAFT with ${refreshed.total_recipients} valid contacts, but CANNOT send yet because: ${waReadiness.reason}. Tell them once connected they can reply "Start" or click Start Campaign.`
              : `Confirm the campaign draft is saved in the database with ${refreshed.total_recipients} valid contacts (${refreshed.skipped_invalid_count} skipped without valid phone), show the personalized sample preview, and tell the user to reply "Start" (or click the Start Campaign button above) to begin sending immediately.`,
      };
    }
  } else if (detected.intent === 'update_campaign' && activeOrDraftCampaign) {
    const wasRunning = activeOrDraftCampaign.status === 'running';
    let newTpl =
      currentExtractedTemplate ||
      normalizeAndPersonalizeTemplate(activeOrDraftCampaign.message_template, {
        personalizeWithName: true,
      });

    // If the user gave a natural-language modification instruction (and didn't paste a full replacement template),
    // let the configured AI model adapt the existing template while preserving {{name}} placeholders.
    if (!currentExtractedTemplate) {
      const editAiCfg = await loadAiConfig(db, accountId, { requireActive: false }).catch(
        () => null
      );
      if (editAiCfg) {
        try {
          const adapted = await generateReply({
            config: editAiCfg,
            systemPrompt: [
              'You update a WhatsApp outreach campaign template based on the user instruction.',
              'Use {{name}} for the recipient/contact name placeholder (never [Contact Name]).',
              'Preserve the core business offer, sender identity, and language unless asked to change them.',
              'Output ONLY the updated message template text — no quotes, no markdown fences, no commentary.',
            ].join(' '),
            messages: [
              {
                role: 'user',
                content: `Current template:\n${activeOrDraftCampaign.message_template}\n\nUser instruction:\n${message}`,
              },
            ],
          });
          if (adapted.text && adapted.text.trim().length >= 20) {
            newTpl = normalizeAndPersonalizeTemplate(adapted.text.trim(), {
              personalizeWithName: detected.wantsPersonalizeByName,
            });
          }
        } catch {
          // Keep deterministic normalized template
        }
      }
    }

    const updated = await updateJarvisCampaign(workDb, accountId, activeOrDraftCampaign.id, {
      action: wasRunning ? 'pause' : undefined,
      messageTemplate: newTpl,
      personalizeWithName: true,
      minDelaySeconds: currentTiming.explicit ? currentTiming.minDelaySeconds : undefined,
      maxDelaySeconds: currentTiming.explicit ? currentTiming.maxDelaySeconds : undefined,
    });

    assistantMetadata.campaignId = updated.id;
    executedToolSummary = {
      tool: 'update_campaign',
      campaignId: updated.id,
      previousStatus: activeOrDraftCampaign.status,
      currentStatus: updated.status,
      sentAlreadyCount: updated.sent_count,
      pendingRemainingCount: updated.pending_count ?? updated.total_recipients - updated.sent_count,
      updatedTemplate: updated.message_template,
      samplePersonalizedPreview: updated.sample_preview,
      instructionToAssistant:
        'Confirm the campaign was paused (if it was running) and updated in the database so every remaining contact gets personalized with their name (show the exact sample preview). Ask the user to reply "Start" (or click Resume Campaign) to continue.',
    };
  } else if (detected.intent === 'pause_campaign' && activeOrDraftCampaign) {
    const paused = await updateJarvisCampaign(workDb, accountId, activeOrDraftCampaign.id, {
      action: 'pause',
    });
    assistantMetadata.campaignId = paused.id;
    executedToolSummary = {
      tool: 'pause_campaign',
      campaignId: paused.id,
      status: paused.status,
      sentCount: paused.sent_count,
      failedCount: paused.failed_count,
      pendingCount: paused.pending_count,
    };
  } else if (detected.intent === 'cancel_campaign' && activeOrDraftCampaign) {
    const cancelled = await updateJarvisCampaign(workDb, accountId, activeOrDraftCampaign.id, {
      action: 'cancel',
    });
    assistantMetadata.campaignId = cancelled.id;
    executedToolSummary = {
      tool: 'cancel_campaign',
      campaignId: cancelled.id,
      status: cancelled.status,
      sentCount: cancelled.sent_count,
      cancelledRemainingCount: cancelled.pending_count,
    };
  } else if (detected.intent === 'start_or_resume_campaign' && activeOrDraftCampaign) {
    if (!waReadiness.ready) {
      executedToolSummary = {
        tool: 'start_campaign_blocked',
        campaignId: activeOrDraftCampaign.id,
        status: activeOrDraftCampaign.status,
        whatsAppReady: false,
        reason: waReadiness.reason,
        instructionToAssistant: `Be 100% honest: explain that the campaign CANNOT start yet because ${waReadiness.reason}. Never pretend messages are being sent.`,
      };
    } else {
      const started = await updateJarvisCampaign(workDb, accountId, activeOrDraftCampaign.id, {
        action: activeOrDraftCampaign.started_at ? 'resume' : 'start',
      });
      const stepRes = await processActiveJarvisCampaigns(workDb, {
        accountId,
        campaignId: started.id,
        maxRuntimeMs: 0,
        allowSleepBetweenSends: false,
      }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

      const refreshed =
        (await listJarvisCampaigns(workDb, accountId, 5)).find((c) => c.id === started.id) ??
        started;

      assistantMetadata.campaignId = refreshed.id;
      executedToolSummary = {
        tool: 'start_or_resume_campaign',
        campaignId: refreshed.id,
        status: refreshed.status,
        totalRecipients: refreshed.total_recipients,
        sentCount: refreshed.sent_count,
        failedCount: refreshed.failed_count,
        pendingCount: refreshed.pending_count,
        lastError: refreshed.last_error,
        minDelaySeconds: refreshed.min_delay_seconds,
        maxDelaySeconds: refreshed.max_delay_seconds,
        samplePreview: refreshed.sample_preview,
        immediateFirstSendStep: stepRes,
        instructionToAssistant:
          refreshed.status === 'paused' && refreshed.last_error
            ? `CRITICAL: The first send failed and paused the campaign with real error: "${refreshed.last_error}". Report this exact error honestly so the user can fix their WhatsApp bridge/connection!`
            : `Confirm the campaign is now LIVE (${refreshed.sent_count}/${refreshed.total_recipients} already sent, ${refreshed.pending_count} remaining at ${refreshed.min_delay_seconds}–${refreshed.max_delay_seconds}s random intervals). Mention they can watch live progress in the Campaign Monitor card right above this chat and see every delivered thread appear in Inbox.`,
      };
    }
  } else if (detected.intent === 'campaign_status' && activeOrDraftCampaign) {
    const freshList = await listJarvisCampaigns(workDb, accountId, 5);
    const current = freshList.find((c) => c.id === activeOrDraftCampaign.id) ?? activeOrDraftCampaign;
    executedToolSummary = {
      tool: 'get_campaign_status',
      campaignId: current.id,
      name: current.name,
      status: current.status,
      totalRecipients: current.total_recipients,
      sentCount: current.sent_count,
      failedCount: current.failed_count,
      repliedCount: current.replied_count,
      pendingCount: current.pending_count,
      skippedInvalidCount: current.skipped_invalid_count,
      lastSentAt: current.last_sent_at,
      nextSendAt: current.next_send_at,
      lastError: current.last_error,
      recentRecipients: (current.recent_recipients ?? []).map((r) => ({
        name: r.recipient_name,
        phone: r.phone,
        status: r.status,
        sentAt: r.sent_at,
        error: r.error_message,
      })),
      instructionToAssistant:
        'Report ONLY the exact real database counts above (sentCount, failedCount, pendingCount, status, lastError). NEVER claim messages were sent if sentCount is 0.',
    };
  }

  const latestCampaigns = await listJarvisCampaigns(workDb, accountId, 8);
  const observations = buildDeterministicObservations(snapshot);
  const aiCfg = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null);
  const kbExcerpts =
    aiCfg && message.length < 1500
      ? await retrieveKnowledge(db, accountId, aiCfg, message, 4)
      : [];

  let replyText = '';
  const proposedActions: JarvisActionRecord[] = [];

  if (aiCfg) {
    try {
      const systemPrompt = [
        `You are ${config.agent_name}, the ${config.agent_role} for ${profile.company_name || 'this business'}.`,
        'You have live 360-degree visibility and real execution tools across WhatsApp Inbox, Outreach Campaigns, Contacts/Lead Scores, Sales Pipelines, Marketing Studio, Buffer Omnichannel, and the Knowledge Base.',
        'STRICT ANTI-HALLUCINATION RULES (MANDATORY):',
        '1. NEVER invent, roleplay, or claim that a campaign was started, paused, resumed, or completed unless `executedToolResult` or `liveCampaigns` below explicitly shows it with real database IDs and counts.',
        '2. NEVER invent contact counts (e.g. do not say 96 contacts if `totalValidRecipients` is 90 and `skippedInvalidCount` is 4 — report the exact real numbers and name the skipped entries!).',
        '3. NEVER tell the user they must enable Jarvis 24/7 just to draft or confirm a Command Console campaign: you can launch any campaign right from this console when the user confirms ("Start" / "Go ahead") or via the Start Campaign button.',
        '4. If `whatsAppReady` is false or `lastError` is set, report the exact connection error transparently so the user can reconnect WhatsApp.',
        '5. Reply in the same language the user is speaking (English or French), concisely and clearly.',
        executedToolSummary
          ? `\n--- EXECUTED TOOL RESULT THIS TURN (100% GROUND TRUTH) ---\n${JSON.stringify(executedToolSummary, null, 2)}`
          : '',
        `\n--- LIVE OUTREACH CAMPAIGNS IN DATABASE ---\n${JSON.stringify(
          latestCampaigns.slice(0, 3).map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            totalRecipients: c.total_recipients,
            sentCount: c.sent_count,
            failedCount: c.failed_count,
            repliedCount: c.replied_count,
            pendingCount: c.pending_count,
            skippedInvalidCount: c.skipped_invalid_count,
            delaySeconds: `${c.min_delay_seconds}-${c.max_delay_seconds}s`,
            lastSentAt: c.last_sent_at,
            lastError: c.last_error,
          }))
        )}`,
        `\n--- WHATSAPP CONNECTION STATUS ---\n${JSON.stringify(waReadiness)}`,
        `\n--- COMPANY DNA ---\n${compileCompanyProfileMarkdown(profile).slice(0, 1800)}`,
        kbExcerpts.length > 0
          ? `\n--- RELEVANT KNOWLEDGE BASE EXCERPTS ---\n${kbExcerpts.join('\n---\n').slice(0, 1800)}`
          : '',
        `\n--- LIVE ECOSYSTEM TELEMETRY (${snapshot.capturedAt}) ---\n${JSON.stringify({
          healthScore: snapshot.healthScore,
          pillars: snapshot.pillars,
          inbox: {
            open: snapshot.inbox.openConversations,
            waiting15m: snapshot.inbox.unansweredOver15m,
            waiting2h: snapshot.inbox.unansweredOver2h,
            urgentThreads: snapshot.inbox.urgentThreads.slice(0, 5),
          },
          leads: {
            total: snapshot.leads.totalContacts,
            new24h: snapshot.leads.newContacts24h,
            hot: snapshot.leads.hotCount,
            warm: snapshot.leads.warmCount,
            cold: snapshot.leads.coldCount,
            hotWithoutDeal: snapshot.leads.hotWithoutDeal.slice(0, 5),
          },
          pipeline: {
            openCount: snapshot.pipeline.openDealsCount,
            openValue: snapshot.pipeline.openDealsValue,
            won7d: snapshot.pipeline.wonDeals7dCount,
            wonRevenue7d: snapshot.pipeline.wonRevenue7d,
            stalled: snapshot.pipeline.stalledDeals.slice(0, 5),
          },
          marketing: snapshot.marketing,
          omnichannel: snapshot.omnichannel,
          knowledge: snapshot.knowledge,
          recentJarvisActions: recentActionsRes.data ?? [],
          autonomyMode: config.autonomy_mode,
          jarvis24x7Enabled: config.is_enabled,
          typingSimulationEnabled: config.typing_simulation_enabled,
        })}`,
      ]
        .filter(Boolean)
        .join('\n');

      const priorTurns: ChatMessage[] = historyChronological
        .slice(0, -1)
        .map((m) => ({
          role: m.role,
          content: compactMessageForLlmHistory(m.content),
        }));

      const userContentForLlm =
        targetContacts.length >= 5
          ? `${compactMessageForLlmHistory(message)}\n\n[System note: Deterministically parsed ${targetContacts.length} valid contacts and ${parsedPastedList.skippedInvalid.length} invalid/unverified entries from this message.]`
          : message;

      const gen = await generateReply({
        config: aiCfg,
        systemPrompt,
        messages: [...priorTurns, { role: 'user', content: userContentForLlm }],
      });
      replyText = gen.text.trim();
    } catch {
      replyText = '';
    }
  }

  // Deterministic fallback response when LLM is unconfigured or errors
  if (!replyText) {
    if (executedToolSummary) {
      replyText = buildDeterministicCampaignReply(executedToolSummary, config.agent_name);
    } else {
      const bullets = observations
        .slice(0, 4)
        .map((o) => `- **[${o.severity.toUpperCase()}] ${o.title}**: ${o.detail}`)
        .join('\n');
      replyText = [
        `**${config.agent_name} Live Ecosystem Briefing (Health: ${snapshot.healthScore}/100)**`,
        '',
        `- **Inbox**: ${snapshot.inbox.openConversations} open threads (${snapshot.inbox.unansweredOver15m} waiting >15m, ${snapshot.inbox.unansweredOver2h} waiting >2h)`,
        `- **Leads & Pipeline**: ${snapshot.leads.hotCount} Hot leads (${snapshot.leads.hotWithoutDeal.length} without open deals), ${snapshot.pipeline.openDealsCount} open deals worth ${snapshot.pipeline.openDealsValue}, ${snapshot.pipeline.stalledDealsCount} stalled >7d`,
        `- **Outreach Campaigns**: ${latestCampaigns.length > 0 ? `${latestCampaigns[0]!.name} — ${latestCampaigns[0]!.status.toUpperCase()} (${latestCampaigns[0]!.sent_count}/${latestCampaigns[0]!.total_recipients} sent)` : 'None active'}`,
        `- **Omnichannel (Buffer)**: ${snapshot.omnichannel.bufferConnected ? `${snapshot.omnichannel.presenceScore}/100 across ${snapshot.omnichannel.connectedChannels} channels (${snapshot.omnichannel.scheduledQueueTotal} queued)` : 'Not connected yet'}`,
        '',
        '**Top Priorities:**',
        bullets,
      ].join('\n');
    }
  }

  // Queue generic ecosystem proposals ONLY when the user isn't running a campaign command
  if (
    detected.intent === 'none' &&
    /\b(follow[- ]?up|queue|draft|create deal|fix|nudge|re-?engage|post)\b/i.test(message)
  ) {
    const proposals = buildDeterministicProposals(snapshot, profile).slice(0, 3);
    for (const p of proposals) {
      // workDb: signed-in users cannot write jarvis_actions (migration 058).
      const { data: inserted } = await workDb
        .from('jarvis_actions')
        .insert({
          account_id: accountId,
          action_type: p.action_type,
          status: 'pending_approval',
          priority: p.priority,
          title: p.title,
          reasoning: `${p.reasoning} (Proposed via Jarvis Command Console)`,
          target_contact_id: p.target_contact_id ?? null,
          target_conversation_id: p.target_conversation_id ?? null,
          target_deal_id: p.target_deal_id ?? null,
          payload: p.payload,
        })
        .select('*')
        .single();
      if (inserted) proposedActions.push(inserted as JarvisActionRecord);
    }
    if (proposedActions.length > 0) {
      replyText += `\n\nI queued **${proposedActions.length} ready-to-execute action(s)** in your Action Queue for 1-click approval.`;
    }
  }

  assistantMetadata.usedLlm = Boolean(aiCfg);

  const { data: assistantRow, error: asstErr } = await db
    .from('jarvis_chat_messages')
    .insert({
      account_id: accountId,
      user_id: userId,
      role: 'assistant',
      content: replyText,
      proposed_action_ids: proposedActions.map((a) => a.id),
      metadata: assistantMetadata,
    })
    .select('*')
    .single();

  if (asstErr || !assistantRow) {
    throw new Error(asstErr?.message || 'Failed to save Jarvis reply');
  }

  return {
    userMessage: userRow as JarvisChatMessage,
    assistantMessage: assistantRow as JarvisChatMessage,
    proposedActions,
    campaigns: latestCampaigns,
  };
}

function buildDeterministicCampaignReply(
  summary: Record<string, unknown>,
  agentName: string
): string {
  const tool = String(summary.tool || '');
  if (summary.success === false) {
    return `**${agentName}: not done**\n\n${summary.error}`;
  }
  if (tool === 'save_campaign_template_draft') {
    return [
      `**${agentName} Campaign Template Ready**`,
      '',
      `- **Random Pacing**: ${summary.minDelaySeconds}s–${summary.maxDelaySeconds}s between messages (with human typing simulation)`,
      `- **WhatsApp Status**: ${summary.whatsAppStatusNote}`,
      '',
      '**Personalized Preview (for `Hôtel Le Best`):**',
      `> ${String(summary.sampleRenderedForHotelLeBest || '').replace(/\n/g, '\n> ')}`,
      '',
      'Paste your contact list (names + phone numbers) or specify a CRM segment (e.g. "all warm leads") to create and launch the campaign.',
    ].join('\n');
  }
  if (tool === 'create_campaign') {
    const status = String(summary.status || 'draft');
    const skipped = Number(summary.skippedInvalidCount ?? 0);
    return [
      `**Campaign ${status === 'running' ? 'Launched & Sending Live' : 'Prepared'}**`,
      '',
      `- **Valid WhatsApp Contacts**: ${summary.totalValidRecipients}`,
      skipped > 0 ? `- **Skipped (missing/unverified phone)**: ${skipped}` : null,
      `- **Random Delay**: ${summary.minDelaySeconds}s–${summary.maxDelaySeconds}s`,
      `- **Live Progress**: ${summary.sentSoFar}/${summary.totalValidRecipients} sent (${summary.pendingRemaining} pending)`,
      summary.whatsAppIssue ? `- **WhatsApp Warning**: ${summary.whatsAppIssue}` : null,
      '',
      '**Sample Personalized Message:**',
      `> ${String(summary.samplePersonalizedPreview || '').slice(0, 500).replace(/\n/g, '\n> ')}`,
      '',
      status === 'running'
        ? 'Messages are being delivered right now and threads are appearing live in your **Inbox**.'
        : 'Reply **"Start"** (or click **Start Campaign** in the Campaign Monitor above) to begin sending.',
    ]
      .filter(Boolean)
      .join('\n');
  }
  if (tool === 'update_campaign') {
    return [
      `**Campaign Updated (${String(summary.currentStatus).toUpperCase()})**`,
      '',
      `- **Already Sent**: ${summary.sentAlreadyCount}`,
      `- **Remaining Contacts Updated**: ${summary.pendingRemainingCount}`,
      '',
      '**New Personalized Preview:**',
      `> ${String(summary.samplePersonalizedPreview || '').slice(0, 500).replace(/\n/g, '\n> ')}`,
      '',
      'Reply **"Start"** (or click **Resume Campaign** above) to continue sending.',
    ].join('\n');
  }
  if (tool === 'start_or_resume_campaign') {
    if (summary.lastError && summary.status === 'paused') {
      return `**Campaign Paused — WhatsApp Send Error**\n\nCould not deliver message: \`${summary.lastError}\`\n\nPlease check your WhatsApp connection in **Settings → MboWazap**, then click **Resume Campaign**.`;
    }
    return `**Campaign Running Live**\n\n- **Sent**: ${summary.sentCount} / ${summary.totalRecipients}\n- **Remaining**: ${summary.pendingCount}\n- **Pacing**: ${summary.minDelaySeconds}s–${summary.maxDelaySeconds}s random delay\n\nCheck **Inbox** and the **Live Campaign Monitor** card above for real-time delivery status.`;
  }
  if (tool === 'get_campaign_status') {
    return [
      `**Live Campaign Telemetry — ${summary.name}**`,
      '',
      `- **Status**: ${String(summary.status).toUpperCase()}`,
      `- **Sent**: ${summary.sentCount} / ${summary.totalRecipients}`,
      `- **Failed**: ${summary.failedCount}`,
      `- **Replied**: ${summary.repliedCount}`,
      `- **Pending**: ${summary.pendingCount}`,
      summary.lastError ? `- **Last Error**: ${summary.lastError}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  }
  return `**${agentName} Action Executed**\n\n\`\`\`json\n${JSON.stringify(summary, null, 2)}\n\`\`\``;
}
