import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Fingerprint,
  MessageCircle,
  Paperclip,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Smartphone,
} from 'lucide-react';
import { apiRequest, createIdempotencyKey } from '../services/api';
import { formatDate, formatMoney, t, tPaymentStatus } from '../i18n';
import { buildContributionReceiptText, exportContributionReceiptPdf } from '../services/pdf';
import type {
  AdminContactSettings,
  CurrencyCode,
  ExchangeRate,
  GroupMember,
  LanguageCode,
  PaymentMethod,
  PaymentProviderConfig,
  PaymentTransaction,
  TontineGroup,
  TontineRound,
  User,
} from '../types';

interface PaymentsViewProps {
  user: User;
  lang: LanguageCode;
  displayCurrency: CurrencyCode;
  rates: ExchangeRate[];
  groups: TontineGroup[];
  members: GroupMember[];
  rounds: TontineRound[];
  transactions: PaymentTransaction[];
  providers: PaymentProviderConfig[];
  adminContact: AdminContactSettings | null;
  payModalInit: { open: boolean; groupId?: string; roundId?: string };
  onClosePayModal: () => void;
  onOpenPayModal: (groupId?: string, roundId?: string) => void;
  onRefreshData: () => Promise<void>;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  user,
  lang,
  displayCurrency,
  rates,
  groups,
  members,
  rounds,
  transactions,
  providers,
  adminContact,
  payModalInit,
  onClosePayModal,
  onOpenPayModal,
  onRefreshData,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    checkoutUrl?: string;
    lastPaidTx?: PaymentTransaction;
  } | null>(null);

  // Payment form state
  const [selectedGroupId, setSelectedGroupId] = useState(
    payModalInit.groupId || groups[0]?.id || ''
  );
  const [selectedRoundId, setSelectedRoundId] = useState(payModalInit.roundId || '');
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('AIRTEL_DIRECT');
  const [phone, setPhone] = useState(user.phone);
  const [amount, setAmount] = useState('100');
  const [pin, setPin] = useState('');
  const [biometricConfirmed, setBiometricConfirmed] = useState(true);
  const [manualRef, setManualRef] = useState('');
  const [receiptFileName, setReceiptFileName] = useState<string | null>(null);
  const [receiptDataUrl, setReceiptDataUrl] = useState<string | undefined>(undefined);
  const [forMemberId, setForMemberId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Refund modal
  const [refundTx, setRefundTx] = useState<PaymentTransaction | null>(null);
  const [refundPin, setRefundPin] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);

  // Share Receipt Modal
  const [shareTx, setShareTx] = useState<PaymentTransaction | null>(null);
  const [sharePhoneInput, setSharePhoneInput] = useState('');
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  function openShareModal(tx: PaymentTransaction) {
    setShareTx(tx);
    setSharePhoneInput(tx.userPhone);
    setCopiedReceipt(false);
  }

  // Sync modal initial group/round when opened from outside
  React.useEffect(() => {
    if (payModalInit.open) {
      setModalError(null);
      const gid = payModalInit.groupId || groups[0]?.id || '';
      setSelectedGroupId(gid);
      const grp = groups.find((g) => g.id === gid);
      if (grp) setAmount(String(grp.contributionAmount));
      const matchingRound =
        rounds.find(
          (r) =>
            r.id === payModalInit.roundId &&
            r.status !== 'DISTRIBUTED' &&
            r.status !== 'COLLECTED'
        ) ||
        rounds.find((r) => r.groupId === gid && (r.status === 'ACTIVE' || r.status === 'OVERDUE')) ||
        rounds.find((r) => r.groupId === gid && r.status === 'PENDING');
      setSelectedRoundId(matchingRound ? matchingRound.id : '');
    }
  }, [payModalInit, groups, rounds]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0],
    [groups, selectedGroupId]
  );

  const availableRounds = useMemo(
    () =>
      rounds.filter(
        (r) =>
          activeGroup &&
          r.groupId === activeGroup.id &&
          r.status !== 'DISTRIBUTED' &&
          r.status !== 'COLLECTED'
      ),
    [rounds, activeGroup]
  );

  const groupMembersForOfficer = useMemo(
    () =>
      members.filter(
        (m) => activeGroup && m.groupId === activeGroup.id && m.status === 'APPROVED'
      ),
    [members, activeGroup]
  );

  const isFinanceOfficer = Boolean(
    activeGroup &&
      (user.role === 'SUPER_ADMIN' ||
        activeGroup.presidentId === user.id ||
        activeGroup.treasurerId === user.id)
  );

  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      const matchText =
        tx.userName.toLowerCase().includes(search.toLowerCase()) ||
        tx.providerTxId.toLowerCase().includes(search.toLowerCase()) ||
        tx.operatorName.toLowerCase().includes(search.toLowerCase()) ||
        tx.groupName.toLowerCase().includes(search.toLowerCase());
      const matchStatus = statusFilter === 'ALL' || tx.status === statusFilter;
      return matchText && matchStatus;
    });
  }, [transactions, search, statusFilter]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setReceiptFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setReceiptDataUrl(typeof reader.result === 'string' ? reader.result : undefined);
    };
    reader.readAsDataURL(file);
  }

  async function handleInitiatePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup) return;
    const roundIdToUse = selectedRoundId || availableRounds[0]?.id;
    if (!roundIdToUse) {
      setModalError(t(lang, 'noOpenRoundErr'));
      return;
    }
    setSubmitting(true);
    setModalError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        transaction: PaymentTransaction;
        apiMode?: string;
        checkoutUrl?: string;
      }>('/api/payments/initiate', {
        method: 'POST',
        headers: {
          'Idempotency-Key': createIdempotencyKey(),
        },
        body: JSON.stringify({
          groupId: activeGroup.id,
          roundId: roundIdToUse,
          method: selectedMethod,
          phone,
          amount: Number(amount),
          pin,
          manualRef: manualRef || undefined,
          receiptAttachment: receiptDataUrl,
          forMemberUserId: forMemberId || undefined,
        }),
      });
      setPin('');
      setManualRef('');
      setReceiptFileName(null);
      setReceiptDataUrl(undefined);
      onClosePayModal();
      await onRefreshData();
      setFeedback({
        type: 'ok',
        text:
          res.transaction.status === 'PENDING_USSD'
            ? t(lang, 'txSentMsg', {
                mode: res.apiMode || 'API',
                ref: res.transaction.providerTxId,
              })
            : t(lang, 'txPaidMsg', { ref: res.transaction.providerTxId }),
        checkoutUrl: res.checkoutUrl,
        lastPaidTx: res.transaction.status === 'PAID' ? res.transaction : undefined,
      });
      // Poll once after 2.6s for sandbox webhook completion
      if (res.transaction.status === 'PENDING_USSD' && res.apiMode === 'SANDBOX_SIMULATED') {
        setTimeout(() => {
          onRefreshData().catch(() => {});
        }, 2600);
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyStatus(txId: string) {
    try {
      const res = await apiRequest<{ transaction: PaymentTransaction }>(
        `/api/payments/${txId}/verify`
      );
      await onRefreshData();
      setFeedback({
        type: 'ok',
        text: t(lang, 'statusVerifiedMsg', {
          ref: res.transaction.providerTxId,
          status: tPaymentStatus(lang, res.transaction.status),
        }),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error',
      });
    }
  }

  async function handleRefundSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTx) return;
    setRefundError(null);
    try {
      await apiRequest(`/api/payments/${refundTx.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ pin: refundPin, reason: refundReason }),
      });
      setRefundTx(null);
      setRefundPin('');
      setRefundReason('');
      await onRefreshData();
      setFeedback({ type: 'ok', text: t(lang, 'txReversedMsg') });
    } catch (err) {
      setRefundError(err instanceof Error ? err.message : 'Error');
    }
  }

  const selectedProviderObj = providers.find((p) => p.id === selectedMethod);
  const adminWaDigits = (adminContact?.whatsappNumber || '+243815988527').replace(/\D/g, '');
  const adminWaLink = `https://wa.me/${adminWaDigits}?text=${encodeURIComponent(
    `${adminContact?.whatsappConditionsText || t(lang, 'waDefaultGreeting')}\n${activeGroup?.name || 'Tontine+'} · ${amount} ${activeGroup?.currency || 'USD'} · ${user.fullName} (${user.phone})`
  )}`;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-4 backdrop-blur-md ${
            feedback.type === 'ok'
              ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-700 text-blue-900 dark:text-sky-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span>{feedback.text}</span>
            {feedback.lastPaidTx && (
              <button
                type="button"
                onClick={() => openShareModal(feedback.lastPaidTx!)}
                className="px-2.5 py-1 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>
                  {t(lang, 'shareReceipt')} {t(lang, 'shareOnWhatsappSuffix')}
                </span>
              </button>
            )}
            {feedback.checkoutUrl && (
              <a
                href={feedback.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline whitespace-nowrap"
              >
                {t(lang, 'openPaymentPage')}
              </a>
            )}
            <a
              href={adminWaLink}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold underline whitespace-nowrap inline-flex items-center gap-1"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>{t(lang, 'confirmOnWaAdmin')}</span>
            </a>
          </div>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold underline">
            {t(lang, 'close')}
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'searchTxPlaceholder')}
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs font-medium"
          >
            <option value="ALL">{t(lang, 'allStatuses')}</option>
            <option value="PAID">{tPaymentStatus(lang, 'PAID')}</option>
            <option value="PENDING_USSD">{tPaymentStatus(lang, 'PENDING_USSD')}</option>
            <option value="REFUNDED">{tPaymentStatus(lang, 'REFUNDED')}</option>
            <option value="FAILED">{tPaymentStatus(lang, 'FAILED')}</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => onOpenPayModal()}
          className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Smartphone className="w-4 h-4" />
          <span>{t(lang, 'payNow')}</span>
        </button>
      </div>

      {/* Admin Receiving Phone & WhatsApp Conditions Bar */}
      <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
            <span>
              {t(lang, 'adminReceptionHeader', {
                name: adminContact?.adminName || 'Thierry Mlisho Sambya',
              })}{' '}
              <span className="font-mono text-blue-700 dark:text-sky-400">
                {adminContact?.adminPhone || '+243815988527'}
              </span>
            </span>
          </div>
          <p className="text-slate-500 dark:text-slate-400">
            {adminContact?.whatsappConditionsText || t(lang, 'adminReceptionFallback')}
          </p>
        </div>
        <a
          href={adminWaLink}
          target="_blank"
          rel="noopener noreferrer"
          className="h-9 px-3.5 rounded-lg border border-blue-600 dark:border-sky-500/70 text-blue-700 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          <span>{t(lang, 'waAdminLabel')}</span>
        </a>
      </div>

      {/* Active Operator Routes Summary */}
      <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
          {t(lang, 'activeGatewaysTitle')}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
          {providers
            .filter((p) => p.enabled)
            .map((p) => (
              <span key={p.id} className="tabular-nums">
                <span className="font-semibold text-slate-900 dark:text-slate-200">{p.label}</span> ({p.feePercent}% · {p.environment})
              </span>
            ))}
        </div>
      </div>

      {/* Transactions Ledger Table */}
      <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-blue-200/80 dark:border-blue-800/60 text-slate-500 dark:text-slate-400 bg-blue-50/60 dark:bg-[#071530]/60">
                <th className="py-3 px-4">{t(lang, 'colDateRef')}</th>
                <th className="py-3 px-4">{t(lang, 'colMemberGroup')}</th>
                <th className="py-3 px-4">{t(lang, 'colOperatorChannel')}</th>
                <th className="py-3 px-4 text-right">{t(lang, 'colAmount')}</th>
                <th className="py-3 px-4">{t(lang, 'colStatusWebhook')}</th>
                <th className="py-3 px-4 text-right">{t(lang, 'colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {t(lang, 'noTxFound')}
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-blue-50/60 dark:hover:bg-blue-900/30">
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {tx.providerTxId}
                      </div>
                      <div className="text-slate-500 tabular-nums">
                        {formatDate(tx.createdAt, lang)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{tx.userName}</div>
                      <div className="text-slate-500">
                        {tx.groupName} · {t(lang, 'roundNumberLabel', { num: tx.roundNumber })}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800 dark:text-slate-200">{tx.operatorName}</div>
                      <div className="text-slate-500 font-mono">{tx.userPhone}</div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatMoney(tx.amount, tx.currency, displayCurrency, rates)}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {tx.penaltyAmount > 0 ? (
                          <span className="text-red-500 font-semibold">
                            {t(lang, 'penaltySuffix', { amount: tx.penaltyAmount, currency: tx.currency })}
                          </span>
                        ) : (
                          <span>
                            {t(lang, 'feePrefix', { amount: tx.feeAmount, currency: tx.currency })}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div
                        className={`font-semibold ${
                          tx.status === 'PAID'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : tx.status === 'PENDING_USSD'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-500 dark:text-red-400'
                        }`}
                      >
                        {tPaymentStatus(lang, tx.status)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">{tx.webhookStatus}</div>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {tx.status === 'PENDING_USSD' && (
                        <button
                          type="button"
                          onClick={() => handleVerifyStatus(tx.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 text-amber-800 dark:text-amber-300 font-medium"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{t(lang, 'verifyStatus')}</span>
                        </button>
                      )}
                      {tx.status === 'PAID' && (
                        <>
                          <button
                            type="button"
                            onClick={() => exportContributionReceiptPdf(tx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 dark:border-blue-700 font-medium hover:bg-blue-50 dark:hover:bg-blue-900/40"
                          >
                            <Download className="w-3 h-3" />
                            <span>{t(lang, 'downloadReceipt')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openShareModal(tx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold"
                            title={t(lang, 'shareModalTitle')}
                          >
                            <Share2 className="w-3 h-3" />
                            <span>{t(lang, 'shareReceipt')}</span>
                          </button>
                        </>
                      )}
                      {(user.role === 'SUPER_ADMIN' || user.role === 'PRESIDENT') && tx.status === 'PAID' && (
                        <button
                          type="button"
                          onClick={() => setRefundTx(tx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-medium"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{t(lang, 'reverseTxBtn')}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Money / Cash Payment Modal */}
      {payModalInit.open && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleInitiatePayment}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {t(lang, 'payModalTitle')}
              </h3>
              <button
                type="button"
                onClick={onClosePayModal}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                {t(lang, 'close')}
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {modalError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">{t(lang, 'groupFieldLabel')}</label>
                <select
                  value={selectedGroupId}
                  onChange={(e) => {
                    const gid = e.target.value;
                    setSelectedGroupId(gid);
                    const g = groups.find((x) => x.id === gid);
                    if (g) setAmount(String(g.contributionAmount));
                    const r =
                      rounds.find(
                        (x) => x.groupId === gid && (x.status === 'ACTIVE' || x.status === 'OVERDUE')
                      ) || rounds.find((x) => x.groupId === gid && x.status === 'PENDING');
                    setSelectedRoundId(r ? r.id : '');
                  }}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t(lang, 'roundFieldLabel')}</label>
                <select
                  value={selectedRoundId || availableRounds[0]?.id || ''}
                  onChange={(e) => setSelectedRoundId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                >
                  {availableRounds.map((r) => (
                    <option key={r.id} value={r.id}>
                      {t(lang, 'roundNumberLabel', { num: r.roundNumber })} · {r.beneficiaryName} (
                      {formatDate(r.dueDate, lang)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(() => {
              const targetRound =
                availableRounds.find((r) => r.id === (selectedRoundId || availableRounds[0]?.id));
              if (!targetRound || !activeGroup) return null;
              const remaining = Math.max(0, targetRound.expectedAmount - targetRound.collectedAmount);
              const pct = Math.min(
                100,
                Math.round((targetRound.collectedAmount / Math.max(targetRound.expectedAmount, 1)) * 100)
              );
              const dueMs = new Date(targetRound.dueDate).getTime();
              const isPastGrace =
                Date.now() > dueMs + activeGroup.penaltyGraceDays * 86400000;
              return (
                <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-[#071530] border border-blue-200 dark:border-blue-800 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {t(lang, 'roundProgressLabel', { num: targetRound.roundNumber })}
                    </span>
                    <span className="font-mono tabular-nums text-blue-700 dark:text-sky-400">
                      {formatMoney(targetRound.collectedAmount, targetRound.currency)} /{' '}
                      {formatMoney(targetRound.expectedAmount, targetRound.currency)} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 bg-blue-100 dark:bg-blue-950 rounded-full overflow-hidden">
                    <div className="h-full bg-[#2563EB] rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {t(lang, 'remainingToCollect', {
                        amount: formatMoney(remaining, targetRound.currency),
                      })}
                    </span>
                    {isPastGrace && (
                      <span className="text-red-500 font-semibold">
                        {t(lang, 'lateAutoPenalty', { pct: activeGroup.penaltyPercent })}
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="block text-xs font-medium mb-1">
                {t(lang, 'operatorSelectLabel')}
              </label>
              <select
                value={selectedMethod}
                onChange={(e) => setSelectedMethod(e.target.value as PaymentMethod)}
                className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
              >
                {providers
                  .filter(
                    (p) =>
                      p.enabled &&
                      (isFinanceOfficer || (p.id !== 'CASH' && p.id !== 'MOBILE_MANUAL'))
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} — {t(lang, 'feeShortLabel', { pct: p.feePercent })} ({p.countries[0]})
                    </option>
                  ))}
              </select>
              {selectedProviderObj && (
                <p className="text-[11px] font-mono text-slate-500 dark:text-sky-300/75 mt-1">
                  {selectedProviderObj.hasCredentials
                    ? t(lang, 'liveApiReady')
                    : t(lang, 'sandboxModeLabel')}{' '}
                  ·{' '}
                  {selectedProviderObj.environment === 'live'
                    ? selectedProviderObj.baseUrlLive || selectedProviderObj.endpointSummary
                    : selectedProviderObj.baseUrlSandbox || selectedProviderObj.endpointSummary}
                </p>
              )}
            </div>

            {isFinanceOfficer && (selectedMethod === 'CASH' || selectedMethod === 'MOBILE_MANUAL') && (
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t(lang, 'recordForMemberLabel')}
                </label>
                <select
                  value={forMemberId}
                  onChange={(e) => setForMemberId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                >
                  <option value="">{t(lang, 'myselfOption', { name: user.fullName })}</option>
                  {groupMembersForOfficer.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.fullName} ({m.phone})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t(lang, 'mobileMoneyPhoneLabel')}
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+243992165640"
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t(lang, 'amountPartialLabel', { currency: activeGroup?.currency || 'USD' })}
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
                />
              </div>
            </div>

            {(selectedMethod === 'CASH' || selectedMethod === 'MOBILE_MANUAL') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={manualRef}
                  onChange={(e) => setManualRef(e.target.value)}
                  placeholder={t(lang, 'manualRefPlaceholder')}
                  className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs font-mono"
                />
                <label className="h-10 px-3 rounded-lg border border-dashed border-blue-300 dark:border-blue-700 flex items-center gap-2 text-xs cursor-pointer">
                  <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                  <span className="truncate">{receiptFileName || t(lang, 'receiptPhotoPicker')}</span>
                  <input type="file" accept="image/*,.pdf" onChange={handleFileChange} className="hidden" />
                </label>
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-[#071530] border border-blue-200 dark:border-blue-800 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium">
                  <Fingerprint className="w-4 h-4 text-blue-700 dark:text-sky-400" />
                  <span>{t(lang, 'biometricAuthLabel')}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setBiometricConfirmed(!biometricConfirmed)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold ${
                    biometricConfirmed
                      ? 'bg-[#1D4ED8] text-white'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600'
                  }`}
                >
                  {biometricConfirmed ? t(lang, 'validatedBtn') : t(lang, 'activateBtn')}
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t(lang, 'pin4DigitsLabel')}</label>
                <input
                  type="password"
                  required
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#0B1D3D] text-sm font-mono tracking-widest"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <a
                href={adminWaLink}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-blue-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>
                  {t(lang, 'waAdminLabel')} ({adminContact?.whatsappNumber || '+243815988527'})
                </span>
              </a>
              <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClosePayModal}
                className="h-10 px-4 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting || !biometricConfirmed}
                className="h-10 px-5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submitting ? t(lang, 'initiatingUssd') : t(lang, 'confirmAndPay')}</span>
              </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Share Receipt Modal (WhatsApp to Payer + Copy + PDF) */}
      {shareTx && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Share2 className="w-4 h-4 text-blue-600 dark:text-sky-400" />
                <span>{t(lang, 'shareModalTitle')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShareTx(null)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                {t(lang, 'close')}
              </button>
            </div>

            <div className="text-xs space-y-1.5">
              <label className="block font-medium text-slate-700 dark:text-slate-300">
                {t(lang, 'sharePhoneLabel', { name: shareTx.userName })}
              </label>
              <input
                type="tel"
                value={sharePhoneInput}
                onChange={(e) => setSharePhoneInput(e.target.value)}
                placeholder="+243..."
                className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono text-sm"
              />
            </div>

            <pre className="p-3 rounded-xl bg-blue-50/70 dark:bg-[#071530] border border-blue-200 dark:border-blue-800 text-[11px] font-mono whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-56 overflow-y-auto">
              {buildContributionReceiptText(shareTx, lang)}
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportContributionReceiptPdf(shareTx)}
                  className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const txt = buildContributionReceiptText(shareTx, lang);
                    try {
                      if (navigator.share) {
                        await navigator.share({ title: `${shareTx.providerTxId}`, text: txt });
                      } else {
                        await navigator.clipboard?.writeText(txt);
                      }
                    } catch {
                      await navigator.clipboard?.writeText(txt);
                    }
                    setCopiedReceipt(true);
                  }}
                  className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {copiedReceipt ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedReceipt ? t(lang, 'copied') : t(lang, 'copy')}</span>
                </button>
              </div>
              <a
                href={`https://wa.me/${sharePhoneInput.replace(/\D/g, '')}?text=${encodeURIComponent(
                  buildContributionReceiptText(shareTx, lang)
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{t(lang, 'sendOnWhatsapp')}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Refund / Contrepassation Modal */}
      {refundTx && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleRefundSubmit}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t(lang, 'refundModalTitle', { ref: refundTx.providerTxId })}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(lang, 'refundNotice')}
            </p>
            {refundError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {refundError}
              </div>
            )}
            <input
              type="text"
              required
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder={t(lang, 'refundReasonPlaceholder')}
              className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
            />
            <input
              type="password"
              required
              maxLength={4}
              value={refundPin}
              onChange={(e) => setRefundPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder={t(lang, 'refundPinPlaceholder')}
              className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTx(null)}
                className="h-9 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
              >
                {t(lang, 'reverseTxBtn')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
