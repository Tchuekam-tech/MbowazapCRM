'use client';

// ============================================================
// MboWazapConfig — Settings → MboWazap (Bot Gateway)
//
// Complete production-grade WhatsApp pairing & companion management
// connecting directly to the real Baileys runtime on TchuekBot.
//
// Explicit 4-state lifecycle:
//   1. Disconnected: "Not connected" → [Connect WhatsApp]
//   2. Pairing: "Connecting..." → Code / QR + live countdown + poll
//   3. Connected: "Connected" → +237... + Online + Brain selector + [Disconnect]
//   4. Failed / Expired: "Connection failed" → Reason + [Try again]
//
// Failures are local to the attempt in this tab: [Try again] always leads
// back to state 1, whatever the server last recorded.
// ============================================================

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  Loader2,
  QrCode,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Unplug,
  Zap,
} from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan } from '@/hooks/use-can';
import { SettingsChip, StatusDot } from './settings-chip';
import { SettingsPanelHead } from './settings-panel-head';

export type MbowazapUIState =
  | 'disconnected'
  | 'pairing'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'expired';

interface StatusResponse {
  ok: boolean;
  status: MbowazapUIState;
  configured: boolean;
  configIssues?: string[];
  provider: 'meta' | 'mbowazap';
  phone: string | null;
  rawPhone?: string | null;
  displayName: string | null;
  brain: 'tchuekbot' | 'wacrm';
  davilaAvailable?: boolean;
  connectedAt: string | null;
  lastSeenAt: string | null;
  pairing?: {
    ref: string;
    expiresAt: string;
  } | null;
  failureReason?: string | null;
}

/** How often a displayed QR is replaced by the bot's current one. */
const QR_REFRESH_MS = 5000;

interface ActivePairingSession {
  method: 'code' | 'qr';
  code?: string;
  qr?: string;
  pairingRef: string;
  expiresAt: string;
}

export function MboWazapConfig() {
  const canEdit = useCan('edit-settings');

  const [loading, setLoading] = useState(true);
  const [statusData, setStatusData] = useState<StatusResponse | null>(null);

  // Pairing setup inputs
  const [pairMode, setPairMode] = useState<'code' | 'qr'>('code');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [pairingLoading, setPairingLoading] = useState(false);
  const [cancellingPairing, setCancellingPairing] = useState(false);
  const [activePairing, setActivePairing] = useState<ActivePairingSession | null>(null);
  const [isLinking, setIsLinking] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(0);

  // Explicit failure / error state
  const [errorState, setErrorState] = useState<{
    failed: boolean;
    reason: string;
  } | null>(null);

  const [copiedCode, setCopiedCode] = useState(false);
  const [switchingBrain, setSwitchingBrain] = useState(false);

  // Disconnect dialog
  const [showDisconnectDialog, setShowDisconnectDialog] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);
  const countdownTimerRef = useRef<NodeJS.Timeout | null>(null);
  const copyTimerRef = useRef<NodeJS.Timeout | null>(null);
  const mountedRef = useRef(true);
  const attemptSeqRef = useRef(0);

  // 1. Fetch current status from /api/mbowazap/status. A stale server-side
  // "expired" pairing is shown as a note on the connect form, not as a
  // failure: turning it into errorState made [Try again] a dead end.
  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/mbowazap/status', { cache: 'no-store' });
      const data: StatusResponse = await res.json();
      if (!mountedRef.current) return;
      if (data.ok) {
        setStatusData(data);
        if (data.status === 'connected' || data.status === 'connecting') {
          setActivePairing(null);
          setIsLinking(false);
          setErrorState(null);
        }
      } else {
        toast.error((data as { error?: string }).error || 'Failed to fetch WhatsApp status');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      console.error('[MboWazapConfig] fetch error:', err);
      toast.error('Network error loading WhatsApp status');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    fetchStatus();
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [fetchStatus]);

  // Keyed on the pairing, not the whole object: QR refreshes replace
  // activePairing and must not restart the countdown or the poll.
  const pairingExpiresAt = activePairing?.expiresAt;
  const pairingRef = activePairing?.pairingRef;
  const pairingMethod = activePairing?.method;

  // 2. Countdown timer for active pairing expiration
  useEffect(() => {
    if (!pairingExpiresAt) {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      setSecondsRemaining(0);
      return;
    }

    const targetTime = Date.parse(pairingExpiresAt);
    const updateCountdown = () => {
      const remaining = Number.isFinite(targetTime)
        ? Math.max(0, Math.floor((targetTime - Date.now()) / 1000))
        : 0;
      setSecondsRemaining(remaining);
      if (remaining <= 0) {
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
        setErrorState({
          failed: true,
          reason: 'The pairing request expired. WhatsApp links must be confirmed within 2 minutes.',
        });
        setActivePairing(null);
        setIsLinking(false);
      }
    };

    updateCountdown();
    countdownTimerRef.current = setInterval(updateCountdown, 1000);

    return () => {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, [pairingExpiresAt]);

  // 3. Real-time short-polling during pairing or connecting state
  useEffect(() => {
    setIsLinking(false);
    if (!pairingRef) {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const stopPolling = () => {
      cancelled = true;
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    pollTimerRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/mbowazap/poll?ref=${encodeURIComponent(pairingRef)}`, {
          cache: 'no-store',
        });
        const json = await res.json();
        if (cancelled || !mountedRef.current || !json.ok) return;
        if (json.connected) {
          stopPolling();
          toast.success('WhatsApp connected successfully!');
          setActivePairing(null);
          setIsLinking(false);
          setErrorState(null);
          fetchStatus();
        } else if (json.state === 'linking') {
          setIsLinking(true);
        } else if (json.state === 'failed') {
          stopPolling();
          setErrorState({
            failed: true,
            reason: json.reason || 'WhatsApp pairing failed. Please try again.',
          });
          setActivePairing(null);
          setIsLinking(false);
        } else if (
          json.state === 'expired' ||
          json.state === 'logged_out' ||
          json.state === 'disconnected'
        ) {
          // 'expired': the account no longer carries this ref — a newer
          // pairing (another tab) or a disconnect replaced it.
          stopPolling();
          setErrorState({
            failed: true,
            reason:
              json.state === 'expired'
                ? 'This pairing was cancelled or replaced by a newer one.'
                : json.state === 'disconnected'
                  ? 'WhatsApp disconnected before pairing completed. Please try again.'
                  : 'WhatsApp unlinked the device right after pairing.',
          });
          setActivePairing(null);
          setIsLinking(false);
        }
      } catch {
        // Ignore transient network errors during background polling
      }
    }, 2000);

    return stopPolling;
  }, [pairingRef, fetchStatus]);

  // 3b. WhatsApp rotates the linking QR (60 s for the first one, 20 s after
  // that), so a QR shown once goes stale long before the countdown ends.
  useEffect(() => {
    if (!pairingRef || pairingMethod !== 'qr' || isLinking) return;

    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/mbowazap/pair/qr', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pairingRef }),
          cache: 'no-store',
        });
        const json = await res.json();
        if (cancelled || !mountedRef.current) return;
        if (!res.ok || !json.ok) {
          if (json.code === 'pairing_closed' || json.code === 'pairing_expired') {
            clearInterval(timer);
          } else if (json.code === 'pairing_failed') {
            clearInterval(timer);
            setErrorState({
              failed: true,
              reason: json.error || 'WhatsApp closed the QR session. Please try again.',
            });
            setActivePairing(null);
            setIsLinking(false);
          }
          return;
        }
        if (!json.qr) return;
        setActivePairing((prev) =>
          prev && prev.pairingRef === pairingRef && prev.qr !== json.qr
            ? { ...prev, qr: json.qr }
            : prev
        );
      } catch {
        // Keep the current QR; the next refresh may succeed.
      }
    }, QR_REFRESH_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pairingRef, pairingMethod, isLinking]);

  // 4. Initiate Pairing
  async function handleStartPairing() {
    if (!canEdit || pairingLoading) return;
    const seq = ++attemptSeqRef.current;
    setPairingLoading(true);
    setErrorState(null);
    setIsLinking(false);

    try {
      const res = await fetch('/api/mbowazap/pair', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          method: pairMode,
          phone: pairMode === 'code' ? phoneNumber : undefined,
        }),
      });

      const json = await res.json();
      if (!mountedRef.current || seq !== attemptSeqRef.current) return;
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to request pairing code');
      }

      setActivePairing({
        method: json.method,
        code: json.code,
        qr: json.qr,
        pairingRef: json.pairingRef,
        expiresAt: json.expiresAt,
      });

      if (json.method === 'code') {
        toast.info('Pairing code generated! Enter it into WhatsApp on your phone.');
      } else {
        toast.info('QR Code ready! Scan it using WhatsApp on your phone.');
      }
    } catch (err) {
      if (!mountedRef.current || seq !== attemptSeqRef.current) return;
      const message = err instanceof Error ? err.message : '';
      setErrorState({
        failed: true,
        reason: message || 'Could not communicate with the MboWazap WhatsApp engine.',
      });
      toast.error(message || 'Pairing request failed');
    } finally {
      if (mountedRef.current && seq === attemptSeqRef.current) {
        setPairingLoading(false);
      }
    }
  }

  // 5. Brain switch
  async function handleSwitchBrain(newBrain: 'tchuekbot' | 'wacrm') {
    if (!canEdit || switchingBrain || statusData?.brain === newBrain) return;
    setSwitchingBrain(true);
    try {
      const res = await fetch('/api/mbowazap/brain', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brain: newBrain }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to update brain');
      }

      setStatusData((prev) => (prev ? { ...prev, brain: newBrain } : null));
      if (json.bot_sync === 'failed') {
        toast.warning(
          'Saved here, but TchuekBot could not be reached — Davila may not reflect this change until the bot reconnects.'
        );
      } else {
        toast.success(
          newBrain === 'tchuekbot'
            ? 'Davila AI Assistant activated on TchuekBot'
            : 'WACRM Flows & Internal AI Assistant activated'
        );
      }
    } catch (err) {
      toast.error((err instanceof Error && err.message) || 'Failed to switch brain');
    } finally {
      setSwitchingBrain(false);
    }
  }

  // 6. Disconnect
  async function handleDisconnect() {
    if (!canEdit || disconnecting) return;
    setDisconnecting(true);
    try {
      const res = await fetch('/api/mbowazap/disconnect', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to disconnect');
      }

      setShowDisconnectDialog(false);
      setActivePairing(null);
      setErrorState(null);
      toast.success('WhatsApp session disconnected and credentials purged.');
      fetchStatus();
    } catch (err) {
      toast.error((err instanceof Error && err.message) || 'Failed to disconnect');
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleCopyCode() {
    if (!activePairing?.code) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(activePairing.code);
      setCopiedCode(true);
      toast.success('Pairing code copied to clipboard');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedCode(false);
      }, 2500);
    } catch {
      toast.error('Could not copy automatically — please select and copy the code manually.');
    }
  }

  async function cancelPairingRef(refToCancel: string): Promise<boolean> {
    setCancellingPairing(true);
    try {
      const res = await fetch('/api/mbowazap/pair/cancel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pairingRef: refToCancel }),
      });
      const result = await res.json();
      if (!res.ok || !result.ok) {
        throw new Error(result.error || 'Could not cancel pairing');
      }
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not cancel pairing');
      return false;
    } finally {
      if (mountedRef.current) setCancellingPairing(false);
    }
  }

  async function handleResetToTryAgain() {
    attemptSeqRef.current += 1;
    if (activePairing) {
      const cancelled = await cancelPairingRef(activePairing.pairingRef);
      if (!cancelled) return;
    }
    setActivePairing(null);
    setIsLinking(false);
    setErrorState(null);
    await fetchStatus();
  }

  async function handleCancelServerPairing() {
    const serverRef = statusData?.pairing?.ref;
    if (!serverRef || cancellingPairing) return;
    const cancelled = await cancelPairingRef(serverRef);
    if (!cancelled) return;
    toast.success('Previous pairing cancelled. You can start a new connection now.');
    await fetchStatus();
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const isConfigured = statusData?.configured ?? false;
  const serverStatus = statusData?.status ?? 'disconnected';
  // Linked, with the bot re-establishing the socket.
  const isReconnecting = serverStatus === 'connecting';
  // Exactly one card at a time. Between pairing, failed and the connect
  // form only this tab's own attempt decides; the server's record of an
  // older attempt ('pairing' / 'expired') is a note on the form.
  const isConnected = serverStatus === 'connected' || isReconnecting;
  const isPairing = !isConnected && Boolean(activePairing);
  const isFailed = !isConnected && !isPairing && Boolean(errorState?.failed);

  return (
    <div className="space-y-6">
      <SettingsPanelHead
        title="MboWazap Gateway (TchuekBot)"
        description="Pair your WhatsApp companion number via Baileys and synchronize chats, contacts, deals, and Davila sales AI with WACRM."
        action={
          <div className="flex items-center gap-2">
            {isReconnecting ? (
              <SettingsChip variant="warn">
                <Loader2 className="size-3 animate-spin text-amber-500" />
                Reconnecting
              </SettingsChip>
            ) : isConnected ? (
              <SettingsChip variant="ok">
                <StatusDot tone="ok" />
                Connected
              </SettingsChip>
            ) : isPairing ? (
              <SettingsChip variant="warn">
                <Loader2 className="size-3 animate-spin text-amber-500" />
                Pairing in progress
              </SettingsChip>
            ) : isFailed ? (
              <SettingsChip variant="warn">
                <StatusDot tone="muted" className="bg-amber-500" />
                Failed
              </SettingsChip>
            ) : (
              <SettingsChip variant="muted">
                <StatusDot tone="muted" />
                Not connected
              </SettingsChip>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={fetchStatus}
              title="Refresh status"
            >
              <RefreshCw className="size-3.5" />
            </Button>
          </div>
        }
      />

      {/* Bridge Configuration Notice */}
      {!isConfigured && (
        <Alert variant="warning">
          <AlertCircle className="size-4 text-warning" />
          <AlertTitle className="font-semibold">MboWazap Bridge is not configured</AlertTitle>
          <AlertDescription className="mt-2 space-y-2 text-[13px] leading-relaxed text-foreground/85">
            {statusData?.configIssues && statusData.configIssues.length > 0 && (
              <ul className="list-disc pl-5 space-y-1 text-xs">
                {statusData.configIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
            <p>
              To link WACRM to TchuekBot, set the following environment variables in your{' '}
              <code className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-xs text-foreground">
                .env.local
              </code>{' '}
              (or Railway service variables):
            </p>
            <div className="rounded-lg bg-background/90 p-3 font-mono text-xs text-foreground border border-border">
              <div>MBOWAZAP_BOT_URL=http://localhost:8080</div>
              <div>MBOWAZAP_SECRET=your_secure_shared_hmac_secret_at_least_32_chars</div>
            </div>
            <p className="text-xs text-muted-foreground">
              Ensure <code className="font-mono">MBOWAZAP_SECRET</code> matches the one in TchuekBot{' '}
              <code className="font-mono">.env</code>.
            </p>
          </AlertDescription>
        </Alert>
      )}

      {/* ============================================================ */}
      {/* STATE 1: CONNECTED                                           */}
      {/* ============================================================ */}
      {isConnected && (
        <Card className="border-emerald-500/20 bg-emerald-500/[0.02]">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Smartphone className="size-6" />
                </div>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    WhatsApp
                  </div>
                  <CardTitle className="text-xl font-bold tracking-tight text-foreground">
                    {statusData?.phone || 'Connected'}
                  </CardTitle>
                  <CardDescription className="flex items-center gap-2 mt-0.5">
                    {statusData?.displayName && (
                      <>
                        <span className="font-medium text-foreground">
                          {statusData.displayName}
                        </span>
                        <span>•</span>
                      </>
                    )}
                    <span className="flex items-center gap-1.5">
                      <span
                        className={`inline-block size-2 rounded-full ${
                          isReconnecting ? 'bg-warning' : 'bg-success'
                        }`}
                      />
                      {isReconnecting ? 'Status: Reconnecting…' : 'Status: Online'}
                    </span>
                  </CardDescription>
                </div>
              </div>
              <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
                Live Baileys Gateway
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">Companion Status</div>
                <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span
                    className={`size-2 rounded-full ${isReconnecting ? 'bg-amber-500' : 'bg-emerald-500'}`}
                  />
                  {isReconnecting ? 'Linked, reconnecting' : 'Online & Linked'}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">Active Brain</div>
                <div className="mt-1 text-sm font-semibold text-foreground capitalize">
                  {statusData?.brain === 'tchuekbot' ? 'Davila AI (TchuekBot)' : 'WACRM AI & Flows'}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">Last Telemetry Sync</div>
                <div className="mt-1 text-sm font-semibold text-foreground">
                  {statusData?.lastSeenAt
                    ? new Date(statusData.lastSeenAt).toLocaleTimeString()
                    : 'Active'}
                </div>
              </div>
            </div>

            {/* AI Brain Selection */}
            <div className="mt-6 rounded-xl border border-border bg-card p-4">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-foreground">AI Automation Driver</h3>
                <p className="text-xs text-muted-foreground">
                  {statusData?.davilaAvailable
                    ? 'Choose whether customer replies are handled by Davila AI on the bot or WACRM Flows.'
                    : 'Replies use your own business setup. Turn on auto-reply and describe your business under AI Agents.'}
                </p>
              </div>

              {!statusData?.davilaAvailable && (
                <Link href="/agents" className="mb-3 inline-block text-xs font-medium text-primary underline">
                  Set up AI Agents
                </Link>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                {statusData?.davilaAvailable && (
                  <button
                    type="button"
                    disabled={!canEdit || switchingBrain}
                    onClick={() => handleSwitchBrain('tchuekbot')}
                    className={`flex flex-col rounded-lg border p-3.5 text-left transition-all ${
                      statusData?.brain === 'tchuekbot'
                        ? 'border-primary bg-primary/5 shadow-sm'
                        : 'border-border bg-card hover:bg-muted/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 font-medium text-sm text-foreground">
                        <Bot className="size-4 text-primary" />
                        TchuekBot (Davila AI)
                      </span>
                      {statusData?.brain === 'tchuekbot' && (
                        <CheckCircle2 className="size-4 text-primary" />
                      )}
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                      Davila qualifies leads, handles objections, shares product catalog/Tally forms, and marks deals won automatically.
                    </p>
                  </button>
                )}

                <button
                  type="button"
                  disabled={!canEdit || switchingBrain}
                  onClick={() => handleSwitchBrain('wacrm')}
                  className={`flex flex-col rounded-lg border p-3.5 text-left transition-all ${
                    statusData?.brain === 'wacrm'
                      ? 'border-primary bg-primary/5 shadow-sm'
                      : 'border-border bg-card hover:bg-muted/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 font-medium text-sm text-foreground">
                      <Zap className="size-4 text-amber-500" />
                      WACRM Flows & AI
                    </span>
                    {statusData?.brain === 'wacrm' && (
                      <CheckCircle2 className="size-4 text-primary" />
                    )}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                    Your custom Flows and AI assistant handle inbound messages.
                  </p>
                </button>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex justify-between border-t border-border pt-4">
            <div className="text-xs text-muted-foreground">
              Connected at: {statusData?.connectedAt ? new Date(statusData.connectedAt).toLocaleDateString() : 'Active'}
            </div>
            <Button
              variant="destructive"
              size="sm"
              disabled={!canEdit || disconnecting}
              onClick={() => setShowDisconnectDialog(true)}
            >
              <Unplug className="mr-1.5 size-3.5" />
              Disconnect WhatsApp
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* ============================================================ */}
      {/* STATE 2: PAIRING IN PROGRESS                                 */}
      {/* ============================================================ */}
      {isPairing && activePairing && (
        <Card className="border-primary/30 bg-primary/[0.01]">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-primary">
                  WhatsApp
                </div>
                <CardTitle className="text-xl">
                  {isLinking ? 'Finalizing link...' : 'Connecting...'}
                </CardTitle>
                <CardDescription className="mt-1 flex items-center gap-2">
                  <span className="inline-block size-2 rounded-full bg-warning" />
                  <span>
                    {isLinking
                      ? 'WhatsApp accepted the link — completing handshake...'
                      : 'Waiting for confirmation from your phone'}
                  </span>
                </CardDescription>
              </div>
              {secondsRemaining > 0 && (
                <div className="flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 py-1 text-xs font-mono text-muted-foreground">
                  <Clock className="size-3.5" />
                  <span>
                    Expires in {Math.floor(secondsRemaining / 60)}:
                    {(secondsRemaining % 60).toString().padStart(2, '0')}
                  </span>
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="space-y-6">
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-primary/40 bg-card p-8 text-center shadow-sm">
              {activePairing.method === 'code' && activePairing.code ? (
                <div className="w-full max-w-sm space-y-4">
                  <div className="inline-flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Smartphone className="size-6" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-lg text-foreground">Enter this Pairing Code in WhatsApp</h4>
                    <p className="text-xs text-muted-foreground mt-1">
                      Open WhatsApp → Linked Devices → Link with phone number
                    </p>
                  </div>

                  <div className="flex items-center justify-center gap-3 rounded-xl border border-primary/20 bg-primary-soft p-4">
                    <span className="font-mono text-3xl font-semibold tracking-widest tabular-nums text-primary">
                      {activePairing.code}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={handleCopyCode}
                      className="size-9 hover:bg-primary/10"
                      title="Copy code"
                    >
                      {copiedCode ? (
                        <Check className="size-4 text-emerald-500" />
                      ) : (
                        <Copy className="size-4" />
                      )}
                    </Button>
                  </div>

                  <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                    <span>
                      {isLinking
                        ? 'Confirming WhatsApp link...'
                        : 'Waiting for phone handshake...'}
                    </span>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={cancellingPairing}
                    onClick={handleResetToTryAgain}
                    className="mt-2"
                  >
                    {cancellingPairing ? 'Cancelling...' : 'Cancel / Change Number'}
                  </Button>
                </div>
              ) : activePairing.method === 'qr' && activePairing.qr ? (
                <div className="w-full max-w-sm space-y-4">
                  <div className="inline-flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <QrCode className="size-6" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-lg text-foreground">Scan QR Code</h4>
                    <p className="text-xs text-muted-foreground mt-1">
                      Open WhatsApp → Linked Devices → Link a Device
                    </p>
                  </div>

                  <div className="flex justify-center rounded-xl border border-border bg-white p-4 shadow-sm">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activePairing.qr}
                      alt="WhatsApp Pairing QR Code"
                      className="size-56"
                    />
                  </div>

                  <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                    <span>
                      {isLinking
                        ? 'Confirming WhatsApp link...'
                        : 'Waiting for QR scan confirmation...'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    WhatsApp renews this code every few seconds; it updates here automatically.
                  </p>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={cancellingPairing}
                    onClick={handleResetToTryAgain}
                    className="mt-2"
                  >
                    {cancellingPairing ? 'Cancelling...' : 'Cancel'}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 py-6">
                  <Loader2 className="size-8 animate-spin text-primary" />
                  <p className="text-sm font-medium text-foreground">Initializing Baileys gateway...</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ============================================================ */}
      {/* STATE 3: ERROR / FAILED / EXPIRED                             */}
      {/* ============================================================ */}
      {isFailed && (
        <Card className="border-red-500/20 bg-red-500/[0.02]">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-xl bg-red-500/10 text-red-600 dark:text-red-400">
                <AlertCircle className="size-6" />
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">
                  WhatsApp
                </div>
                <CardTitle className="text-xl">Connection failed</CardTitle>
                <CardDescription className="mt-0.5 text-sm text-foreground/80">
                  Reason: {errorState?.reason || statusData?.failureReason || 'Connection attempt timed out or failed.'}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <p className="text-xs text-muted-foreground leading-relaxed">
              If WhatsApp dropped the pairing connection, wait a minute before retrying. Keep your phone online and double-check the number you entered before trying again.
            </p>
          </CardContent>
          <CardFooter className="flex justify-end border-t border-border pt-4">
            <Button
              onClick={handleResetToTryAgain}
              className="flex items-center gap-2"
            >
              <RotateCcw className="size-4" />
              Try again
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* ============================================================ */}
      {/* STATE 4: DISCONNECTED / READY TO CONNECT                     */}
      {/* ============================================================ */}
      {!isConnected && !isPairing && !isFailed && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  WhatsApp
                </div>
                <CardTitle className="text-xl">Not connected</CardTitle>
                <CardDescription className="mt-1">
                  Connect your business WhatsApp number directly via Baileys without Meta verification.
                </CardDescription>
              </div>
              <Badge variant="outline" className="text-muted-foreground">
                Disconnected
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-6">
            {(serverStatus === 'expired' || serverStatus === 'pairing') && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                <div className="flex items-start gap-2">
                  <Info className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>
                    {serverStatus === 'expired'
                      ? 'Your last pairing attempt expired before it was confirmed on the phone. Start a new one below.'
                      : 'A pairing started earlier is still waiting for confirmation. Cancel it before starting a new one.'}
                  </span>
                </div>
                {serverStatus === 'pairing' && statusData?.pairing?.ref && canEdit && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={cancellingPairing}
                    onClick={handleCancelServerPairing}
                  >
                    {cancellingPairing ? (
                      <>
                        <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                        Cancelling...
                      </>
                    ) : (
                      'Cancel active pairing'
                    )}
                  </Button>
                )}
              </div>
            )}

            <Tabs
              value={pairMode}
              onValueChange={(val) => setPairMode(val as 'code' | 'qr')}
              className="w-full"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="code" className="flex items-center gap-2">
                  <Smartphone className="size-4" />
                  Pairing Code (Recommended)
                </TabsTrigger>
                <TabsTrigger value="qr" className="flex items-center gap-2">
                  <QrCode className="size-4" />
                  QR Code
                </TabsTrigger>
              </TabsList>

              <TabsContent value="code" className="mt-4 space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="phoneNumber">WhatsApp Phone Number</Label>
                  <div className="flex gap-2">
                    <Input
                      id="phoneNumber"
                      type="tel"
                      placeholder="e.g. 237653683174 (international format with country code)"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          canEdit &&
                          !pairingLoading &&
                          isConfigured &&
                          phoneNumber.trim()
                        ) {
                          e.preventDefault();
                          handleStartPairing();
                        }
                      }}
                      disabled={!canEdit || pairingLoading || !isConfigured}
                      className="max-w-md font-mono"
                    />
                    <Button
                      onClick={handleStartPairing}
                      disabled={!canEdit || pairingLoading || !isConfigured || !phoneNumber.trim()}
                    >
                      {pairingLoading ? (
                        <>
                          <Loader2 className="mr-2 size-4 animate-spin" />
                          Connecting...
                        </>
                      ) : (
                        'Connect WhatsApp'
                      )}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Enter digits with country code (no + or spaces). WhatsApp will provide an 8-character pairing code to confirm on your phone.
                  </p>
                </div>

                <div className="rounded-lg border border-border bg-muted/40 p-4">
                  <h5 className="flex items-center gap-2 font-medium text-xs text-foreground uppercase tracking-wider">
                    <Info className="size-4 text-primary" />
                    How to connect with pairing code:
                  </h5>
                  <ol className="mt-2 list-inside list-decimal space-y-1.5 text-xs text-muted-foreground">
                    <li>Type your WhatsApp number above and click <strong>Connect WhatsApp</strong>.</li>
                    <li>Open WhatsApp on your mobile phone.</li>
                    <li>Go to <strong>Settings</strong> (or ⋮ menu) → <strong>Linked Devices</strong>.</li>
                    <li>Tap <strong>Link a Device</strong>, then tap <strong>Link with phone number instead</strong> at the bottom.</li>
                    <li>Enter the 8-character code shown on screen.</li>
                  </ol>
                </div>
              </TabsContent>

              <TabsContent value="qr" className="mt-4 space-y-4">
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    Generate an instant QR code and scan it with your phone&apos;s camera directly inside WhatsApp.
                  </p>
                  <Button
                    onClick={handleStartPairing}
                    disabled={!canEdit || pairingLoading || !isConfigured}
                  >
                    {pairingLoading ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        Generating QR...
                      </>
                    ) : (
                      'Connect WhatsApp with QR'
                    )}
                  </Button>
                </div>

                <div className="rounded-lg border border-border bg-muted/40 p-4">
                  <h5 className="flex items-center gap-2 font-medium text-xs text-foreground uppercase tracking-wider">
                    <Info className="size-4 text-primary" />
                    How to connect with QR code:
                  </h5>
                  <ol className="mt-2 list-inside list-decimal space-y-1.5 text-xs text-muted-foreground">
                    <li>Click <strong>Connect WhatsApp with QR</strong>.</li>
                    <li>Open WhatsApp on your phone → <strong>Linked Devices</strong>.</li>
                    <li>Tap <strong>Link a Device</strong> and scan the QR code displayed on screen.</li>
                  </ol>
                </div>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}

      {/* Disconnect Confirmation Dialog */}
      <Dialog open={showDisconnectDialog} onOpenChange={setShowDisconnectDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect WhatsApp?</DialogTitle>
            <DialogDescription>
              This will unpair the Baileys companion session on TchuekBot. Inbound WhatsApp messages will no longer be captured in WACRM until you re-link. Existing chat history and deals remain safe.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setShowDisconnectDialog(false)}
              disabled={disconnecting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDisconnect}
              disabled={disconnecting}
            >
              {disconnecting ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Disconnecting...
                </>
              ) : (
                'Confirm Disconnect'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
