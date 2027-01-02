// ============================================================
// Jarvis Outreach Contact List, Timing & Personalization Parser
//
// Deterministically extracts clean B2B/B2C contact lists from:
//   - Collapsed single-line spreadsheet/PDF pastes with row indices
//     (e.g. "Hôtel Le Best\t+237 673 39 54 93 8\tHôtel Le Bourgeois\t+237...")
//   - Multi-line TSV / CSV / pipe / dash / colon lists
//   - Inline "Name (+phone)" or bare E.164 phone lists
// And adapts message templates with clean WhatsApp formatting &
// per-recipient {{name}} / {{first_name}} / {{company}} substitution.
// ============================================================

import { isValidE164, parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import type { JarvisCampaignSkippedContact } from '@/types/jarvis';

export interface ParsedCampaignContact {
  name: string;
  /** Digits-only international E.164 number (e.g. "237673395493"). */
  phone: string;
  /** Formatted E.164 with leading + (e.g. "+237673395493"). */
  e164: string;
  company?: string | null;
}

export interface ParsedContactListResult {
  contacts: ParsedCampaignContact[];
  skippedInvalid: JarvisCampaignSkippedContact[];
  duplicatesCount: number;
  totalCandidateRows: number;
}

const HEADER_NAME_PATTERNS = /^(name|nom|contact|business|entreprise|company|client|soci[eé]t[eé]|organization)$/i;
const HEADER_PHONE_PATTERNS = /^(phone|t[eé]l[eé]phone|tel|mobile|whatsapp|num[eé]ro|number)$/i;

const EXPLICIT_MISSING_PHONE_PATTERNS =
  /\b(not\s+publicly\s+verified|not\s+verified|non\s+v[eé]rifi[eé]|non\s+disponible|unavailable|unknown|inconnu|aucun|none|n\/a|null|missing|pas\s+de\s+num[eé]ro)\b/i;

/**
 * Known exact national significant number lengths for countries where trailing
 * spreadsheet row indices could otherwise look like extra phone digits.
 */
const COUNTRY_NSN_LENGTHS: Record<string, readonly number[]> = {
  '237': [8, 9], // Cameroon: 9 digits mobile/fixed, 8 digits legacy fixed
  '225': [10, 8], // Côte d'Ivoire
  '221': [9], // Senegal
  '241': [7, 8], // Gabon
  '242': [9], // Congo
  '243': [9], // DRC
  '234': [10], // Nigeria
  '33': [9], // France
  '32': [8, 9], // Belgium
  '1': [10], // US / Canada
};

/** Countries whose leading 0 is part of the number, not a trunk prefix. */
const KEEPS_LEADING_ZERO = new Set(['225', '242']);

/**
 * Normalizes a raw phone candidate into digits-only E.164 (without '+'),
 * or null if invalid.
 */
export function normalizeCampaignPhone(
  raw: string | null | undefined,
  opts: { defaultCountryCode?: string | null } = {}
): string | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (!trimmed || EXPLICIT_MISSING_PHONE_PATTERNS.test(trimmed)) return null;

  // Strip surrounding labels like "Tel:", "WhatsApp:", parentheses around full string
  trimmed = trimmed.replace(/^(?:tel|t[eé]l[eé]phone|whatsapp|wa|phone|mob)\s*[:.-]?\s*/i, '').trim();

  // Convert international 00 prefix (e.g. 00237 673 39 54 93) -> +237...
  if (/^00[1-9]/.test(trimmed)) {
    trimmed = '+' + trimmed.slice(2);
  }

  const defaultCc = (opts.defaultCountryCode || '').replace(/\D/g, '');

  if (trimmed.startsWith('+')) {
    const parsed = parseInternationalPhone(trimmed);
    if (!parsed) return null;
    for (const [cc, validLengths] of Object.entries(COUNTRY_NSN_LENGTHS)) {
      if (parsed.startsWith(cc)) {
        const nsnLen = parsed.length - cc.length;
        if (!validLengths.includes(nsnLen)) {
          return null;
        }
        break;
      }
    }
    return parsed;
  }

  const bareDigits = trimmed.replace(/[\s().-]/g, '');
  if (!/^\d+$/.test(bareDigits)) return null;

  // Already includes country code without '+' (e.g. 237673395493)
  if (defaultCc && bareDigits.startsWith(defaultCc)) {
    const validLengths = COUNTRY_NSN_LENGTHS[defaultCc];
    const nsnLen = bareDigits.length - defaultCc.length;
    if (validLengths ? validLengths.includes(nsnLen) : isValidE164(bareDigits)) {
      return bareDigits;
    }
  }

  for (const [cc, validLengths] of Object.entries(COUNTRY_NSN_LENGTHS)) {
    if (bareDigits.startsWith(cc) && validLengths.includes(bareDigits.length - cc.length)) {
      return bareDigits;
    }
  }

  // Local national number when account country code is known (e.g. 673395493 with defaultCc=237)
  if (defaultCc) {
    const localDigits =
      bareDigits.startsWith('0') && !KEEPS_LEADING_ZERO.has(defaultCc)
        ? bareDigits.slice(1)
        : bareDigits;
    const candidate = defaultCc + localDigits;
    const validLengths = COUNTRY_NSN_LENGTHS[defaultCc];
    if (validLengths ? validLengths.includes(localDigits.length) : isValidE164(candidate)) {
      return candidate;
    }
  }

  return null;
}

function cleanContactName(raw: string): string {
  return raw
    .replace(/^\s*\d{1,4}\s*[.):-]\s*/, '')
    .replace(/^[\s•*–—-]+|[\s•*–—:,-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 140);
}

/**
 * Expands a single tab-separated line where newlines between spreadsheet rows
 * were collapsed into spaces (e.g., when pasted into a single-line input):
 *   "Hôtel Le Best\t+237 673 39 54 93 8\tHôtel Le Bourgeois\t+237 672 74 87 88 9\t..."
 * or
 *   "1\tHôtel Le Best\t+237 673 39 54 93 2\tHôtel Le Bourgeois\t+237 672 74 87 88"
 */
function expandCollapsedTabCells(line: string): Array<{ name: string; rawPhone: string }> | null {
  const rawCells = line.split('\t').map((c) => c.trim());
  if (rawCells.length < 4) return null;

  const cells = [...rawCells];
  // Drop leading row number if present (e.g. "1\tHôtel A\t+237...")
  if (/^\d{1,4}[.)]?$/.test(cells[0] || '') && cells.length >= 3 && !/^\+?\d/.test(cells[1] || '')) {
    cells.shift();
  }

  // Standard 3-column multi-row paste without collapsed spaces would only have <=3 cells per line.
  // If cells.length >= 4 and alternates [Name, PhoneOrStatus + NextRowIdx, Name, ...]:
  if (cells.length < 4) return null;

  const pairCount = Math.floor(cells.length / 2);
  if (pairCount < 2) return null;

  // Check if odd cells (before the last odd cell) carry trailing row index numbers (e.g. "8", "9", "10"...)
  const trailingNums: Array<number | null> = [];
  for (let p = 0; p < pairCount - 1; p++) {
    const valCell = cells[p * 2 + 1] || '';
    const m = /\s+(\d{1,4})$/.exec(valCell);
    trailingNums.push(m ? Number(m[1]) : null);
  }

  let sequentialTransitions = 0;
  let numericTrailingCount = 0;
  for (let i = 0; i < trailingNums.length; i++) {
    if (trailingNums[i] !== null) {
      numericTrailingCount += 1;
      if (i > 0 && trailingNums[i - 1] !== null && trailingNums[i]! === trailingNums[i - 1]! + 1) {
        sequentialTransitions += 1;
      }
    }
  }

  const hasRowIndexSuffix =
    numericTrailingCount >= Math.max(1, Math.floor(trailingNums.length * 0.6)) &&
    (trailingNums.length === 1 || sequentialTransitions >= Math.floor((trailingNums.length - 1) * 0.5));

  const pairs: Array<{ name: string; rawPhone: string }> = [];

  if (hasRowIndexSuffix) {
    for (let p = 0; p < pairCount; p++) {
      const name = cleanContactName(cells[p * 2] || '');
      let valCell = (cells[p * 2 + 1] || '').trim();
      if (p < pairCount - 1) {
        valCell = valCell.replace(/\s+\d{1,4}$/, '').trim();
      }
      if (name || valCell) {
        pairs.push({ name, rawPhone: valCell });
      }
    }
    return pairs.length >= 2 ? pairs : null;
  }

  // Case B: Collapsed tab rows WITHOUT row numbers:
  //   "Hôtel A\t+237 673 39 54 93 Hôtel B\t+237 672 74 87 88"
  // Here cells[0] = Name1, cells[1] = Phone1 + " " + Name2, ..., cells[last] = PhoneN
  const splitCarryPairs: Array<{ name: string; rawPhone: string }> = [];
  let currentName = cleanContactName(cells[0] || '');
  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i] || '';
    if (i === cells.length - 1) {
      splitCarryPairs.push({ name: currentName, rawPhone: cell.trim() });
    } else {
      const m = /^(\+?\d[\d\s().-]{6,20}\d)\s+([^\d+].*)$/.exec(cell);
      if (m) {
        splitCarryPairs.push({ name: currentName, rawPhone: m[1]!.trim() });
        currentName = cleanContactName(m[2]!);
      } else {
        return null;
      }
    }
  }
  return splitCarryPairs.length >= 2 ? splitCarryPairs : null;
}

/**
 * Parses a single logical row (CSV, TSV, pipe, colon, dash, parentheses, or inline phone).
 */
function parseSingleRow(
  line: string
): { name: string; rawPhone: string; explicitInvalid: boolean } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // 1. Tab-separated row: [idx?]\tName\tPhone or Name\tPhone
  if (trimmed.includes('\t')) {
    const cols = trimmed
      .split('\t')
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    if (cols.length >= 2) {
      if (/^\d{1,4}[.)]?$/.test(cols[0]!) && cols.length >= 3) {
        cols.shift();
      }
      if (HEADER_NAME_PATTERNS.test(cols[0]!) && HEADER_PHONE_PATTERNS.test(cols[1]!)) {
        return null;
      }
      // Identify which column looks like a phone or explicit missing phone marker
      const col0HasPlusDigits = /\+?\d[\d\s().-]{6,}/.test(cols[0]!);
      const col1HasPlusDigits = /\+?\d[\d\s().-]{6,}/.test(cols[1]!);
      if (col1HasPlusDigits || EXPLICIT_MISSING_PHONE_PATTERNS.test(cols[1]!)) {
        return {
          name: cleanContactName(cols[0]!),
          rawPhone: cols[1]!,
          explicitInvalid: EXPLICIT_MISSING_PHONE_PATTERNS.test(cols[1]!),
        };
      }
      if (col0HasPlusDigits && !col1HasPlusDigits) {
        return {
          name: cleanContactName(cols[1]!),
          rawPhone: cols[0]!,
          explicitInvalid: false,
        };
      }
    }
  }

  // 2. CSV / Semicolon / Pipe separated: "Name, +237..." or "+237..., Name"
  if (/[,;|]/.test(trimmed) && !trimmed.includes('. ')) {
    const delim = trimmed.includes('|') ? '|' : trimmed.includes(';') ? ';' : ',';
    const cols = trimmed.split(delim).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length >= 2 && cols.length <= 5) {
      const startIdx = /^\d{1,4}$/.test(cols[0]!) && cols.length >= 3 ? 1 : 0;
      const a = cols[startIdx] || '';
      const b = cols[startIdx + 1] || '';
      if (HEADER_NAME_PATTERNS.test(a) && HEADER_PHONE_PATTERNS.test(b)) return null;
      if (/\+?\d[\d\s().-]{6,}\d/.test(b) || EXPLICIT_MISSING_PHONE_PATTERNS.test(b)) {
        return {
          name: cleanContactName(a),
          rawPhone: b,
          explicitInvalid: EXPLICIT_MISSING_PHONE_PATTERNS.test(b),
        };
      }
      if (/\+?\d[\d\s().-]{6,}\d/.test(a)) {
        return { name: cleanContactName(b), rawPhone: a, explicitInvalid: false };
      }
    }
  }

  // 3. Explicit missing phone line: "27 Vision Confort - Not publicly verified"
  const missingMatch = /^(?:\d{1,4}\s*[.):-]?\s*)?(.+?)\s*[-–—:|]\s*(not\s+publicly\s+verified|not\s+verified|non\s+v[eé]rifi[eé]|n\/a|unavailable|aucun)$/i.exec(
    trimmed
  );
  if (missingMatch) {
    return {
      name: cleanContactName(missingMatch[1]!),
      rawPhone: missingMatch[2]!,
      explicitInvalid: true,
    };
  }

  // 4. "Name (+237 673 39 54 93)" or "Name - +237 673 39 54 93" or "+237 673 39 54 93 - Name"
  const phoneFirst = /^(\+\d[\d\s().-]{7,18}\d)\s*[-–—:|]\s*(.+)$/.exec(trimmed);
  if (phoneFirst) {
    return {
      name: cleanContactName(phoneFirst[2]!),
      rawPhone: phoneFirst[1]!,
      explicitInvalid: false,
    };
  }

  const nameFirst = /^(?:\d{1,4}\s*[.):-]\s*)?([^+\n]{2,90}?)\s*(?:[-–—:|]\s*|\(\s*)(\+?\d[\d\s().-]{7,18}\d)\s*\)?$/.exec(
    trimmed
  );
  if (nameFirst) {
    const candidateName = cleanContactName(nameFirst[1]!);
    // Avoid matching prose sentences like "Respond to Rostand (237670101970)" when > 8 words
    if (candidateName.split(/\s+/).length <= 8) {
      return {
        name: candidateName,
        rawPhone: nameFirst[2]!,
        explicitInvalid: false,
      };
    }
  }

  // 5. Bare phone number on its own line
  if (/^\+?\d[\d\s().-]{7,18}\d$/.test(trimmed)) {
    return { name: '', rawPhone: trimmed, explicitInvalid: false };
  }

  return null;
}

/**
 * Extracts all valid WhatsApp campaign contacts + skipped/unverified rows
 * from arbitrary user text (spreadsheets, multi-line lists, collapsed pastes).
 */
export function parseRawContactList(
  rawText: string,
  opts: { defaultCountryCode?: string | null } = {}
): ParsedContactListResult {
  const result: ParsedContactListResult = {
    contacts: [],
    skippedInvalid: [],
    duplicatesCount: 0,
    totalCandidateRows: 0,
  };
  if (!rawText || !rawText.trim()) return result;

  const candidateRows: Array<{ name: string; rawPhone: string; explicitInvalid: boolean }> = [];
  const rawLines = rawText.split(/\r?\n/);

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // First check for collapsed multi-record tab paste on a single line
    const expanded = expandCollapsedTabCells(trimmed);
    if (expanded) {
      for (const item of expanded) {
        candidateRows.push({
          name: item.name,
          rawPhone: item.rawPhone,
          explicitInvalid: EXPLICIT_MISSING_PHONE_PATTERNS.test(item.rawPhone),
        });
      }
      continue;
    }

    const single = parseSingleRow(trimmed);
    if (single) {
      candidateRows.push(single);
      continue;
    }

    // Fallback: multiple comma-separated bare international numbers on one line
    if (!trimmed.includes('\t')) {
      const inlineMatches = [...trimmed.matchAll(/\+\d[\d\s().-]{7,17}\d/g)];
      if (inlineMatches.length >= 2) {
        for (const m of inlineMatches) {
          candidateRows.push({ name: '', rawPhone: m[0], explicitInvalid: false });
        }
      }
    }
  }

  result.totalCandidateRows = candidateRows.length;
  const seenPhones = new Set<string>();

  for (const row of candidateRows) {
    const normalized = normalizeCampaignPhone(row.rawPhone, opts);
    if (!normalized) {
      if (row.explicitInvalid || row.name) {
        result.skippedInvalid.push({
          name: row.name || 'Unknown',
          rawPhone: row.rawPhone,
          reason: EXPLICIT_MISSING_PHONE_PATTERNS.test(row.rawPhone)
            ? 'Phone number not publicly verified / missing'
            : `Invalid phone format ("${row.rawPhone.slice(0, 32)}")`,
        });
      }
      continue;
    }

    if (seenPhones.has(normalized)) {
      result.duplicatesCount += 1;
      continue;
    }
    seenPhones.add(normalized);

    result.contacts.push({
      name: row.name || `+${normalized}`,
      phone: normalized,
      e164: `+${normalized}`,
      company: row.name || null,
    });
  }

  return result;
}

/**
 * Parses natural-language pacing instructions in English or French:
 *   - "random timing no more than 20secs" -> { minDelaySeconds: 5, maxDelaySeconds: 20 }
 *   - "between 10 and 30 seconds" -> { minDelaySeconds: 10, maxDelaySeconds: 30 }
 *   - "pas plus de 15 secondes" -> { minDelaySeconds: 4, maxDelaySeconds: 15 }
 */
export function parseDelayTimingFromText(text: string): {
  minDelaySeconds: number;
  maxDelaySeconds: number;
  explicit: boolean;
} {
  const clean = (text || '').toLowerCase();

  // "between X and Y sec" / "entre X et Y sec" / "X-Y sec"
  const rangeMatch =
    /(?:between|entre|de)\s+(\d{1,3})\s*(?:s|sec|secs|secondes?|seconds?)?\s*(?:and|et|[àa]|-)\s*(\d{1,3})\s*(?:s|sec|secs|secondes?|seconds?)/i.exec(
      clean
    ) || /(\d{1,3})\s*-\s*(\d{1,3})\s*(?:s|sec|secs|secondes?|seconds?)\b/i.exec(clean);

  if (rangeMatch) {
    const a = Math.max(1, Number(rangeMatch[1]));
    const b = Math.max(a, Number(rangeMatch[2]));
    return {
      minDelaySeconds: Math.min(3600, a),
      maxDelaySeconds: Math.min(3600, b),
      explicit: true,
    };
  }

  // "no more than X secs" / "max X s" / "under X seconds" / "pas plus de X s" / "moins de X s"
  const maxMatch =
    /(?:no\s+more\s+than|not\s+more\s+than|at\s+most|max(?:imum)?|under|less\s+than|up\s+to|pas\s+plus\s+de|au\s+plus|maximum|moins\s+de)\s+(\d{1,3})\s*(?:s|sec|secs|secondes?|seconds?)\b/i.exec(
      clean
    );
  if (maxMatch) {
    const maxSec = Math.max(2, Math.min(3600, Number(maxMatch[1])));
    const minSec = Math.max(2, Math.min(maxSec - 1, Math.round(maxSec * 0.25)));
    return {
      minDelaySeconds: minSec,
      maxDelaySeconds: maxSec,
      explicit: true,
    };
  }

  // "every X seconds" / "toutes les X secondes"
  const everyMatch = /(?:every|each|toutes?\s+les|chaque)\s+(\d{1,3})\s*(?:s|sec|secs|secondes?|seconds?)\b/i.exec(
    clean
  );
  if (everyMatch) {
    const target = Math.max(2, Math.min(3600, Number(everyMatch[1])));
    return {
      minDelaySeconds: Math.max(1, Math.floor(target * 0.7)),
      maxDelaySeconds: target,
      explicit: true,
    };
  }

  // Minutes variants: "no more than 1 minute" / "every 2 minutes"
  const minUnitMatch =
    /(?:no\s+more\s+than|max(?:imum)?|every|toutes?\s+les|pas\s+plus\s+de)\s+(\d{1,2})\s*(?:m|min|mins|minutes?)\b/i.exec(
      clean
    );
  if (minUnitMatch) {
    const maxSec = Math.max(10, Math.min(3600, Number(minUnitMatch[1]) * 60));
    return {
      minDelaySeconds: Math.max(5, Math.round(maxSec * 0.4)),
      maxDelaySeconds: maxSec,
      explicit: true,
    };
  }

  return { minDelaySeconds: 5, maxDelaySeconds: 20, explicit: false };
}

/**
 * Formats a collapsed single-line message template into clean WhatsApp
 * paragraphs and injects `{{name}}` personalization when requested.
 */
export function normalizeAndPersonalizeTemplate(
  rawTemplate: string,
  opts: { personalizeWithName?: boolean } = {}
): string {
  let tpl = (rawTemplate || '').trim();
  if (!tpl) return '';

  // Normalize alternative variable syntaxes into canonical {{name}} / {{first_name}} / {{company}}
  tpl = tpl
    .replace(/\[\s*(?:contact\s*name|recipient\s*name|business\s*name|nom(?:\s*du\s*contact)?|name)\s*\]/gi, '{{name}}')
    .replace(/\{\s*(?:contact_name|recipient_name|name|nom)\s*\}/gi, '{{name}}')
    .replace(/\{\{\s*(?:contact_name|recipient_name|nom)\s*\}\}/gi, '{{name}}');

  // If pasted on a single line (no newlines, > 220 chars), restore natural WhatsApp paragraph breaks
  if (!tpl.includes('\n') && tpl.length > 220) {
    tpl = tpl
      // Break right after initial greeting ("Bonjour ..., Je me permets..." -> "Bonjour ...,\n\nJe me permets...")
      .replace(
        /^((?:Bonjour|Bonsoir|Salut|Hello|Hi|Dear)[^,.!?]{0,45}[,!])\s+(?=[A-ZÀ-Ý])/i,
        '$1\n\n'
      )
      // Break before numbered offers (" 1. MboaWazzap :" -> "\n\n1. MboaWazzap :")
      .replace(/\s+(\d+\.\s+[A-ZÀ-Ý])/g, '\n\n$1')
      // Break before closing paragraphs (" Notre objectif", " J'aimerais", " N'hésitez pas")
      .replace(
        /([.!])\s{1,3}((?:Je suis|Nous développons|Notre objectif|J['’]aimerais|N['’]hésitez|Cordialement|Best regards|Looking forward)\b)/g,
        '$1\n\n$2'
      );
  }

  if (opts.personalizeWithName !== false && !/\{\{\s*(?:name|first_name)\s*\}\}/i.test(tpl)) {
    // Replace generic French/English openings with {{name}}
    const replaced = tpl
      .replace(/^(\s*Bonjour)\s+[àa]\s+(?:vous|tous|toutes(?:\s+et\s+[àa]\s+tous)?)\s*([,!.]?)/i, '$1 {{name}}$2')
      .replace(/^(\s*Bonsoir)\s+[àa]\s+(?:vous|tous)\s*([,!.]?)/i, '$1 {{name}}$2')
      .replace(/^(\s*(?:Hello|Hi))\s+(?:there|everyone|all)\s*([,!.]?)/i, '$1 {{name}}$2')
      .replace(/^(\s*(?:Bonjour|Bonsoir|Salut|Hello|Hi))\s*([,!])/i, '$1 {{name}}$2');

    if (replaced !== tpl) {
      tpl = replaced;
    } else {
      const isFrench = /\b(bonjour|je|vous|nous|entreprise|offre)\b/i.test(tpl);
      tpl = `${isFrench ? 'Bonjour' : 'Hello'} {{name}},\n\n${tpl}`;
    }
  }

  return tpl.trim();
}

/**
 * Extracts a base outreach template from a user prompt such as:
 * "I want to send a personalised message to all this contacts at random timing no more than 20secs you will adapte this base template. Bonjour a vous, Je me permets..."
 */
export function extractTemplateFromPrompt(
  text: string,
  opts: { personalizeWithName?: boolean } = {}
): string | null {
  const raw = (text || '').trim();
  if (!raw) return null;

  // 1. Quoted block or fenced code block
  const fenced = /```(?:text|markdown)?\s*([\s\S]{25,}?)```/i.exec(raw);
  if (fenced?.[1]) {
    return normalizeAndPersonalizeTemplate(fenced[1], opts);
  }

  // 2. Explicit marker ("base template:", "template.", "message:", "voici le message :")
  const marker =
    /(?:base\s+template|this\s+template|following\s+(?:template|message)|voici\s+le\s+(?:message|mod[eè]le)|message\s+suivant|template\s+is)\s*[:.-]\s*([\s\S]{25,})$/i.exec(
      raw
    );
  if (marker?.[1]) {
    return normalizeAndPersonalizeTemplate(marker[1], opts);
  }

  // 3. Greeting anchor after instruction prefix ("... adapte this base template. Bonjour a vous, ...")
  const greetingAnchor =
    /(?:^|[.!?\n]\s+)((?:Bonjour|Bonsoir|Salut|Hello\s+(?:{{|\w)|Hi\s+(?:{{|\w)|Dear\s+\w)[\s\S]{30,})$/i.exec(
      raw
    );
  if (greetingAnchor?.[1]) {
    return normalizeAndPersonalizeTemplate(greetingAnchor[1], opts);
  }

  return null;
}

/**
 * Renders the final WhatsApp message for one recipient, gracefully handling
 * missing names or phone-only contacts.
 */
export function renderCampaignMessage(
  template: string,
  recipient: {
    name?: string | null;
    phone?: string | null;
    company?: string | null;
  }
): string {
  const rawName = (recipient.name || '').trim();
  const isPhoneFallback = !rawName || /^\+?\d[\d\s-]+$/.test(rawName);
  const cleanName = isPhoneFallback ? '' : rawName;
  const firstName = cleanName ? cleanName.split(/\s+/)[0] || cleanName : '';
  const company = (recipient.company || cleanName || '').trim();

  let out = template;
  if (!cleanName) {
    // Gracefully degrade "Bonjour {{name}}," -> "Bonjour à vous," / "Hello,"
    out = out
      .replace(/\b(Bonjour|Bonsoir)\s+\{\{\s*(?:name|first_name)\s*\}\}/gi, '$1 à vous')
      .replace(/\b(Hello|Hi)\s+\{\{\s*(?:name|first_name)\s*\}\}/gi, '$1');
  }

  return out
    .replace(/\{\{\s*name\s*\}\}/gi, () => cleanName || 'à vous')
    .replace(/\{\{\s*first_name\s*\}\}/gi, () => firstName || cleanName || 'there')
    .replace(/\{\{\s*company\s*\}\}/gi, () => company || 'votre entreprise')
    .replace(/\{\{\s*phone\s*\}\}/gi, () => recipient.phone || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
