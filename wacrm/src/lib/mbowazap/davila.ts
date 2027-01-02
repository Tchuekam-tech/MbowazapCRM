/**
 * Who may use Davila.
 *
 * Davila (TchuekBot's assistant) carries the platform owner's own persona,
 * prices and catalog, so it must never answer for another business. Every
 * other account replies with wacrm's AI, which is configured per account.
 *
 * `MBOWAZAP_DAVILA_ACCOUNT_IDS` lists the owner's account ids (comma
 * separated). While it is unset, numbers already on Davila stay on it and
 * nobody else can get it.
 */
import type { MbowazapBrain } from './accounts';

function allowList(): Set<string> | null {
  const ids = (process.env.MBOWAZAP_DAVILA_ACCOUNT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

/** Whether the account is one of the platform owner's. */
export function isPlatformOwnerAccount(accountId: string): boolean {
  return allowList()?.has(accountId) ?? false;
}

/** Whether a list is set that leaves this account out. */
export function isDavilaRevoked(accountId: string): boolean {
  const allowed = allowList();
  return allowed !== null && !allowed.has(accountId);
}

/** The brain that actually applies to an account, given what is stored. */
export function effectiveBrain(
  accountId: string,
  stored: string | null | undefined
): MbowazapBrain {
  if (stored === 'wacrm') return 'wacrm';
  const allowed = allowList();
  return !allowed || allowed.has(accountId) ? 'tchuekbot' : 'wacrm';
}

/** Whether the account may switch to (or stay on) Davila. */
export function canUseDavila(
  accountId: string,
  stored: string | null | undefined
): boolean {
  const allowed = allowList();
  return allowed ? allowed.has(accountId) : stored === 'tchuekbot';
}

/** Brain for a new pairing: a number re-pairing keeps its choice. */
export function brainForPairing(
  accountId: string,
  previous: Record<string, unknown> | null
): MbowazapBrain {
  if (
    previous?.provider === 'mbowazap' &&
    typeof previous.mbowazap_brain === 'string'
  ) {
    return effectiveBrain(accountId, previous.mbowazap_brain);
  }
  return allowList()?.has(accountId) ? 'tchuekbot' : 'wacrm';
}
