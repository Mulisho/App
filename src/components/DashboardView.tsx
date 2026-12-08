import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Coins,
  Download,
  Printer,
  TrendingUp,
  Users,
} from 'lucide-react';
import { formatDate, formatMoney, getMonthShortName, t, tFrequency, tRole, tRoundStatus } from '../i18n';
import { exportAnnualPlatformReportPdf } from '../services/pdf';
import type {
  CurrencyCode,
  ExchangeRate,
  GroupMember,
  LanguageCode,
  PaymentTransaction,
  TontineGroup,
  TontineRound,
  User,
} from '../types';

interface DashboardViewProps {
  user: User;
  lang: LanguageCode;
  displayCurrency: CurrencyCode;
  rates: ExchangeRate[];
  groups: TontineGroup[];
  members: GroupMember[];
  rounds: TontineRound[];
  transactions: PaymentTransaction[];
  onNavigate: (tab: 'GROUPS' | 'PAYMENTS' | 'CHAT' | 'ADMIN', groupId?: string) => void;
  onOpenPayModal: (groupId?: string, roundId?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  lang,
  displayCurrency,
  rates,
  groups,
  members,
  rounds,
  transactions,
  onNavigate,
  onOpenPayModal,
}) => {
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

  const convertToDisplay = (amount: number, from: CurrencyCode): number => {
    const src = rates.find((r) => r.currency === from)?.rateToUsd || 1;
    const dst = rates.find((r) => r.currency === displayCurrency)?.rateToUsd || 1;
    return (amount / src) * dst;
  };

  const stats = useMemo(() => {
    const paidTxs = transactions.filter((tx) => tx.status === 'PAID');
    const totalCollectedDisplay = paidTxs.reduce(
      (sum, tx) => sum + convertToDisplay(tx.amount, tx.currency),
      0
    );
    const totalFeesDisplay = paidTxs.reduce(
      (sum, tx) => sum + convertToDisplay(tx.feeAmount, tx.currency),
      0
    );
    const distributedRounds = rounds.filter((r) => r.status === 'DISTRIBUTED');
    const totalDistributedDisplay = distributedRounds.reduce(
      (sum, r) => sum + convertToDisplay(r.collectedAmount, r.currency),
      0
    );

    const expectedSum = rounds
      .filter((r) => r.status !== 'PENDING')
      .reduce((sum, r) => sum + convertToDisplay(r.expectedAmount, r.currency), 0);
    const collectedSum = rounds
      .filter((r) => r.status !== 'PENDING')
      .reduce((sum, r) => sum + convertToDisplay(r.collectedAmount, r.currency), 0);

    const paymentRate =
      expectedSum > 0 ? Math.min(100, Math.round((collectedSum / expectedSum) * 100)) : 100;
    const overdueRounds = rounds.filter((r) => r.status === 'OVERDUE');
    const readyToDistribute = rounds.filter((r) => r.status === 'COLLECTED');
    const pendingApprovals = members.filter((m) => m.status === 'PENDING');

    // Upcoming rounds within 3 days (Rappel automatique 3 jours avant)
    const nowMs = Date.now();
    const upcomingIn3Days = rounds.filter((r) => {
      if (r.status !== 'ACTIVE' && r.status !== 'PENDING') return false;
      const diffDays = Math.ceil((new Date(r.dueDate).getTime() - nowMs) / 86400000);
      return diffDays >= 0 && diffDays <= 3;
    });

    const myMembership = members.find(
      (m) => m.userId === user.id && m.status === 'APPROVED'
    );
    const myGroupApprovedCount = myMembership
      ? members.filter((m) => m.groupId === myMembership.groupId && m.status === 'APPROVED').length
      : 0;

    const myNextRound =
      rounds.find((r) => r.beneficiaryUserId === user.id && r.status !== 'DISTRIBUTED') ||
      rounds.find((r) => r.status === 'ACTIVE');

    const myContributedDisplay = paidTxs
      .filter((tx) => tx.userId === user.id)
      .reduce((sum, tx) => sum + convertToDisplay(tx.amount, tx.currency), 0);

    const myReceivedDisplay = distributedRounds
      .filter((r) => r.beneficiaryUserId === user.id)
      .reduce((sum, r) => sum + convertToDisplay(r.collectedAmount, r.currency), 0);

    const myOverdueCount = overdueRounds.filter((r) => {
      const grp = groups.find((g) => g.id === r.groupId);
      const paidForRound = paidTxs
        .filter((tx) => tx.roundId === r.id && tx.userId === user.id)
        .reduce((s, tx) => s + tx.amount, 0);
      return grp ? paidForRound < grp.contributionAmount : false;
    }).length;

    return {
      totalCollectedDisplay,
      totalDistributedDisplay,
      totalFeesDisplay,
      paymentRate,
      overdueRounds,
      readyToDistribute,
      pendingApprovals,
      upcomingIn3Days,
      myMembership,
      myGroupApprovedCount,
      myNextRound,
      myContributedDisplay,
      myReceivedDisplay,
      myOverdueCount,
    };
  }, [transactions, rounds, members, groups, displayCurrency, rates, user.id]);

  // Real 6-month contribution aggregation computed from PAID transactions
  const monthlySeries = useMemo(() => {
    const now = new Date();
    const buckets: Array<{ key: string; label: string; value: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets.push({ key, label: getMonthShortName(lang, d.getMonth()), value: 0 });
    }
    transactions
      .filter((tx) => tx.status === 'PAID')
      .forEach((tx) => {
        const dt = new Date(tx.createdAt);
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const bucket = buckets.find((b) => b.key === key);
        if (bucket) {
          bucket.value += convertToDisplay(tx.amount, tx.currency);
        }
      });
    return buckets.map((b) => ({ label: b.label, value: Math.round(b.value) }));
  }, [transactions, displayCurrency, rates, lang]);

  // Payment channel distribution
  const channelBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    transactions
      .filter((tx) => tx.status === 'PAID')
      .forEach((tx) => {
        const val = convertToDisplay(tx.amount, tx.currency);
        map.set(tx.operatorName, (map.get(tx.operatorName) || 0) + val);
      });
    const entries = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
    return entries.slice(0, 6).map(([name, val]) => ({
      name,
      value: val,
      percent: Math.round((val / total) * 100),
    }));
  }, [transactions, displayCurrency, rates]);

  if (user.role === 'GUEST') {
    return (
      <div className="space-y-6">
        <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-6">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            {t(lang, 'guestModeTitle')}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(lang, 'guestModeSubtitle')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {groups.map((g) => (
            <div
              key={g.id}
              className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-3"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <span>{g.zone}</span>
                <span aria-hidden="true"> · </span>
                <span>{tFrequency(lang, g.frequency)}</span>
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{g.name}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 line-clamp-2">{g.description}</p>
              <div className="pt-2 border-t border-blue-100 dark:border-blue-800/50 flex items-center justify-between text-sm">
                <span className="text-slate-500 dark:text-slate-400">{t(lang, 'contributionLabel')}</span>
                <span className="font-mono font-semibold text-blue-700 dark:text-sky-400 tabular-nums">
                  {formatMoney(g.contributionAmount, g.currency)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const maxMonthly = Math.max(...monthlySeries.map((m) => m.value), 1);

  return (
    <div className="space-y-6">
      {/* Primary Action Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            <span>{tRole(lang, user.role)}</span>
            <span aria-hidden="true"> · </span>
            <span>{user.zone}</span>
            <span aria-hidden="true"> · </span>
            <span>{t(lang, 'trustInline', { score: user.trustScore })}</span>
            {stats.myMembership && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="font-semibold text-blue-700 dark:text-sky-400">
                  {t(lang, 'queueInline', {
                    pos: stats.myMembership.queuePosition,
                    total: stats.myGroupApprovedCount,
                  })}
                </span>
              </>
            )}
          </p>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
            {t(lang, 'helloUser', { name: user.firstName })}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {user.role !== 'MEMBER' && (
            <>
              <button
                type="button"
                onClick={() =>
                  exportAnnualPlatformReportPdf({
                    groups,
                    rounds,
                    transactions,
                    rates,
                    displayCurrency,
                  })
                }
                className="px-3.5 py-2.5 rounded-lg border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t(lang, 'annualReportPdf')}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-2.5 rounded-lg border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t(lang, 'printBtn')}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onOpenPayModal()}
            className="px-4 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Coins className="w-4 h-4" />
            <span>{t(lang, 'payNow')}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('GROUPS')}
            className="px-4 py-2.5 rounded-lg border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-slate-800 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
          >
            {t(lang, 'viewMyGroups')}
          </button>
        </div>
      </div>

      {/* Role-Specific 4-Column KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{user.role === 'MEMBER' ? t(lang, 'myTotalContributed') : t(lang, 'totalCollected')}</span>
            <TrendingUp className="w-4 h-4 text-sky-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
            {formatMoney(
              user.role === 'MEMBER' ? stats.myContributedDisplay : stats.totalCollectedDisplay,
              displayCurrency
            )}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {t(lang, 'confirmedPaymentsCount', {
              count: transactions.filter((x) => x.status === 'PAID').length,
            })}
          </p>
        </div>

        <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{user.role === 'MEMBER' ? t(lang, 'alreadyReceivedHands') : t(lang, 'totalDistributed')}</span>
            <CheckCircle2 className="w-4 h-4 text-sky-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
            {formatMoney(
              user.role === 'MEMBER' ? stats.myReceivedDisplay : stats.totalDistributedDisplay,
              displayCurrency
            )}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {t(lang, 'potsReadyCount', { count: stats.readyToDistribute.length })}
          </p>
        </div>

        <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{user.role === 'MEMBER' ? t(lang, 'myNextTurn') : t(lang, 'paymentRate')}</span>
            <CalendarClock className="w-4 h-4 text-amber-600" />
          </div>
          {user.role === 'MEMBER' && stats.myNextRound ? (
            <>
              <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
                {t(lang, 'roundNumberLabel', { num: stats.myNextRound.roundNumber })}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {t(lang, 'dueDateLabel', { date: formatDate(stats.myNextRound.dueDate, lang) })} ·{' '}
                {formatMoney(
                  stats.myNextRound.expectedAmount,
                  stats.myNextRound.currency,
                  displayCurrency,
                  rates
                )}
              </p>
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
                {stats.paymentRate}%
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {t(lang, 'activeGroupsCount', {
                  count: groups.filter((g) => g.status === 'ACTIVE').length,
                })}
              </p>
            </>
          )}
        </div>

        <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              {user.role === 'SUPER_ADMIN'
                ? t(lang, 'trackedOperatorFees')
                : user.role === 'MEMBER'
                ? t(lang, 'trustAndDelays')
                : t(lang, 'alertsAndDelays')}
            </span>
            <Users className="w-4 h-4 text-sky-400" />
          </div>
          {user.role === 'SUPER_ADMIN' ? (
            <>
              <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
                {formatMoney(stats.totalFeesDisplay, displayCurrency)}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {t(lang, 'overdueRoundsCount', { count: stats.overdueRounds.length })}
              </p>
            </>
          ) : user.role === 'MEMBER' ? (
            <>
              <p className="text-2xl font-bold text-blue-700 dark:text-sky-400 tabular-nums mt-2">
                {user.trustScore} / 100
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {stats.myOverdueCount > 0
                  ? t(lang, 'delaysToRegularize', { count: stats.myOverdueCount })
                  : t(lang, 'noDelaysVerified')}
              </p>
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-red-600 dark:text-red-400 tabular-nums mt-2">
                {stats.overdueRounds.length + stats.pendingApprovals.length}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {t(lang, 'pendingApprovalsCount', { count: stats.pendingApprovals.length })}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Charts + Actionable Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {t(lang, 'contribTrendTitle')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t(lang, 'contribTrendSubtitle', { currency: displayCurrency })}
              </p>
            </div>
            {hoveredMonth !== null && (
              <span className="text-xs font-mono font-semibold text-blue-700 dark:text-sky-400 tabular-nums">
                {monthlySeries[hoveredMonth].label}:{' '}
                {formatMoney(monthlySeries[hoveredMonth].value, displayCurrency)}
              </span>
            )}
          </div>

          <div className="h-52 flex items-end gap-3 pt-4">
            {monthlySeries.map((item, idx) => {
              const heightPct =
                item.value === 0 ? 6 : Math.max(12, Math.round((item.value / maxMonthly) * 100));
              return (
                <div
                  key={item.label}
                  onMouseEnter={() => setHoveredMonth(idx)}
                  onMouseLeave={() => setHoveredMonth(null)}
                  className="flex-1 flex flex-col items-center gap-2 h-full justify-end cursor-pointer"
                >
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {item.value}
                  </span>
                  <div className="w-full bg-blue-100 dark:bg-blue-950/70 rounded-t-md h-36 flex items-end overflow-hidden">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-md transition-all duration-200 ${
                        hoveredMonth === idx
                          ? 'bg-sky-400'
                          : idx === monthlySeries.length - 1
                          ? 'bg-[#2563EB]'
                          : 'bg-blue-600/45 dark:bg-sky-500/40'
                      }`}
                    />
                  </div>
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Channel Distribution */}
        <div className="lg:col-span-5 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t(lang, 'channelDistTitle')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              {t(lang, 'channelDistSubtitle')}
            </p>
            <div className="space-y-3">
              {channelBreakdown.length === 0 ? (
                <p className="text-xs text-slate-500">{t(lang, 'noTransactions')}</p>
              ) : (
                channelBreakdown.map((ch) => (
                  <div key={ch.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {ch.name}
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                        {formatMoney(ch.value, displayCurrency)} · {ch.percent}%
                      </span>
                    </div>
                    <div className="h-2 bg-blue-100 dark:bg-blue-950/70 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#2563EB] rounded-full"
                        style={{ width: `${ch.percent}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Actionable Alerts & Active Rounds Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-blue-100 dark:border-blue-800/60 flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t(lang, 'activeRoundsTitle')}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('GROUPS')}
              className="text-xs font-semibold text-blue-700 dark:text-sky-400 hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <span>{t(lang, 'manageAll')}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-blue-100 dark:divide-blue-800/50">
            {rounds
              .filter((r) => r.status !== 'PENDING')
              .slice(0, 6)
              .map((r) => {
                const group = groups.find((g) => g.id === r.groupId);
                const pct = Math.min(
                  100,
                  Math.round((r.collectedAmount / Math.max(r.expectedAmount, 1)) * 100)
                );
                return (
                  <div
                    key={r.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-blue-50/70 dark:hover:bg-blue-900/30 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {group?.name || t(lang, 'groupFallback')} ·{' '}
                        {t(lang, 'roundNumberLabel', { num: r.roundNumber })}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        <span>{t(lang, 'beneficiaryLabel', { name: r.beneficiaryName })}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">
                          {t(lang, 'dueDateLabel', { date: formatDate(r.dueDate, lang) })}
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {formatMoney(r.collectedAmount, r.currency, displayCurrency, rates)} /{' '}
                        {formatMoney(r.expectedAmount, r.currency, displayCurrency, rates)}
                      </div>
                      <div
                        className={`text-xs font-medium mt-0.5 ${
                          r.status === 'OVERDUE'
                            ? 'text-red-600 dark:text-red-400'
                            : r.status === 'COLLECTED' || r.status === 'DISTRIBUTED'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {tRoundStatus(lang, r.status)} · {pct}%
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            {t(lang, 'priorityAlertsTitle')}
          </h3>

          {stats.upcomingIn3Days.map((r) => {
            const grp = groups.find((g) => g.id === r.groupId);
            return (
              <div
                key={`rem_${r.id}`}
                className="p-3.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5">
                  <BellRing className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      {t(lang, 'upcomingReminderTitle', {
                        group: grp?.name || t(lang, 'groupFallback'),
                        num: r.roundNumber,
                      })}
                    </p>
                    <p className="text-amber-800 dark:text-amber-300 mt-0.5">
                      {t(lang, 'upcomingReminderDesc', {
                        date: formatDate(r.dueDate, lang),
                        name: r.beneficiaryName,
                      })}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenPayModal(r.groupId, r.id)}
                  className="text-xs font-semibold text-amber-900 dark:text-amber-200 underline whitespace-nowrap shrink-0"
                >
                  {t(lang, 'contributeShort')}
                </button>
              </div>
            );
          })}

          {stats.overdueRounds.map((r) => (
            <div
              key={r.id}
              className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-red-900 dark:text-red-200">
                    {t(lang, 'overdueAlertTitle', {
                      num: r.roundNumber,
                      date: formatDate(r.dueDate, lang),
                    })}
                  </p>
                  <p className="text-red-700 dark:text-red-300 mt-0.5">
                    {t(lang, 'overdueAlertDesc', {
                      name: r.beneficiaryName,
                      remaining: formatMoney(r.expectedAmount - r.collectedAmount, r.currency),
                    })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenPayModal(r.groupId, r.id)}
                className="text-xs font-semibold text-red-700 dark:text-red-300 underline whitespace-nowrap shrink-0"
              >
                {t(lang, 'settleBtn')}
              </button>
            </div>
          ))}

          {stats.readyToDistribute.map((r) => (
            <div
              key={r.id}
              className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                    {t(lang, 'potReadyTitle', { num: r.roundNumber })}
                  </p>
                  <p className="text-emerald-700 dark:text-emerald-300 mt-0.5">
                    {t(lang, 'potReadyDesc', {
                      amount: formatMoney(r.collectedAmount, r.currency),
                      name: r.beneficiaryName,
                    })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('GROUPS', r.groupId)}
                className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 underline whitespace-nowrap shrink-0"
              >
                {t(lang, 'open')}
              </button>
            </div>
          ))}

          {stats.pendingApprovals.map((m) => (
            <div
              key={m.id}
              className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex items-start justify-between gap-3"
            >
              <div className="text-xs">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  {t(lang, 'pendingMembershipTitle', { name: m.fullName })}
                </p>
                <p className="text-amber-700 dark:text-amber-300 mt-0.5">
                  {t(lang, 'pendingMembershipDesc', { phone: m.phone, score: m.trustScore })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('GROUPS', m.groupId)}
                className="text-xs font-semibold text-amber-900 dark:text-amber-200 underline whitespace-nowrap shrink-0"
              >
                {t(lang, 'validateBtn')}
              </button>
            </div>
          ))}

          {stats.upcomingIn3Days.length === 0 &&
            stats.overdueRounds.length === 0 &&
            stats.readyToDistribute.length === 0 &&
            stats.pendingApprovals.length === 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t(lang, 'noCriticalAlerts')}
              </p>
            )}
        </div>
      </div>
    </div>
  );
};
