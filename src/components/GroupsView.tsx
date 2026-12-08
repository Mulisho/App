import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Ban,
  CalendarPlus,
  Check,
  Copy,
  Download,
  Gavel,
  Lock,
  MessageCircle,
  PauseCircle,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Share2,
  Shuffle,
  Trash2,
  UserCheck,
  UserX,
  Vote,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import {
  formatDate,
  formatMoney,
  t,
  tFrequency,
  tGroupStatus,
  tMemberStatus,
  tOrderType,
  tRole,
  tRoundStatus,
  tSubStatus,
} from '../i18n';
import { buildPayoutSlipText, exportGroupStatementPdf, exportPayoutReceiptPdf } from '../services/pdf';
import type {
  AdminContactSettings,
  CurrencyCode,
  ExchangeRate,
  GroupFrequency,
  GroupMember,
  GroupOrderType,
  LanguageCode,
  OrderChangeVote,
  PaymentMethod,
  PaymentProviderConfig,
  PaymentTransaction,
  SaasPlan,
  SaasPlanId,
  SaasSubscription,
  TontineGroup,
  TontineRound,
  User,
} from '../types';

interface GroupsViewProps {
  user: User;
  lang: LanguageCode;
  displayCurrency: CurrencyCode;
  rates: ExchangeRate[];
  groups: TontineGroup[];
  members: GroupMember[];
  rounds: TontineRound[];
  transactions: PaymentTransaction[];
  orderVotes: OrderChangeVote[];
  providers: PaymentProviderConfig[];
  adminContact: AdminContactSettings | null;
  saasPlans: SaasPlan[];
  saasSubscriptions: SaasSubscription[];
  selectedGroupId: string | null;
  onSelectGroup: (id: string | null) => void;
  onRefreshData: () => Promise<void>;
  onOpenPayModal: (groupId: string, roundId?: string) => void;
}

export const GroupsView: React.FC<GroupsViewProps> = ({
  user,
  lang,
  displayCurrency,
  rates,
  groups,
  members,
  rounds,
  transactions,
  orderVotes,
  providers,
  adminContact,
  saasPlans,
  saasSubscriptions,
  selectedGroupId,
  onSelectGroup,
  onRefreshData,
  onOpenPayModal,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');
  const [detailTab, setDetailTab] = useState<'ROUNDS' | 'MEMBERS' | 'GOVERNANCE'>('ROUNDS');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Create Group State
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newZone, setNewZone] = useState(user.zone || 'Goma, RDC');
  const [newCurrency, setNewCurrency] = useState<CurrencyCode>('USD');
  const [newAmount, setNewAmount] = useState('100');
  const [newFreq, setNewFreq] = useState<GroupFrequency>('MONTHLY');
  const [newMaxMembers, setNewMaxMembers] = useState('10');
  const [newOrderType, setNewOrderType] = useState<GroupOrderType>('FIXED');
  const [newPenaltyPct, setNewPenaltyPct] = useState('5');
  const [newRules, setNewRules] = useState('');
  const [newPlanId, setNewPlanId] = useState<SaasPlanId>('PRO');

  // SaaS upgrade state
  const [subPlanChoice, setSubPlanChoice] = useState<SaasPlanId>('PRO');
  const [subMethod, setSubMethod] = useState<PaymentMethod>('AIRTEL_DIRECT');
  const [subPin, setSubPin] = useState('');
  const [subSubmitting, setSubSubmitting] = useState(false);

  // Random wheel draw animation
  const [wheelDrawing, setWheelDrawing] = useState(false);
  const [bidAmount, setBidAmount] = useState('');

  // Payout modal
  const [payoutRound, setPayoutRound] = useState<TontineRound | null>(null);
  const [payoutMethod, setPayoutMethod] = useState<PaymentMethod>('AIRTEL_DIRECT');
  const [treasurerPin, setTreasurerPin] = useState('');
  const [presidentPin, setPresidentPin] = useState('');

  // Lock / Delete PIN prompt & modal error state
  const [pinAction, setPinAction] = useState<'LOCK_ORDER' | 'DELETE_GROUP' | null>(null);
  const [actionPin, setActionPin] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);

  // Cycle History Filter & Edit Group Modal
  const [cycleFilter, setCycleFilter] = useState<string>('ALL');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editZone, setEditZone] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editFreq, setEditFreq] = useState<GroupFrequency>('MONTHLY');
  const [editMaxMembers, setEditMaxMembers] = useState('10');
  const [editPenaltyPct, setEditPenaltyPct] = useState('5');
  const [editGraceDays, setEditGraceDays] = useState('2');
  const [editWithdrawLimit, setEditWithdrawLimit] = useState('500');
  const [editRules, setEditRules] = useState('');
  const [editAvatarUrl, setEditAvatarUrl] = useState('');

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const filteredGroups = useMemo(() => {
    return groups.filter((g) => {
      const matchText =
        g.name.toLowerCase().includes(search.toLowerCase()) ||
        g.zone.toLowerCase().includes(search.toLowerCase()) ||
        g.inviteCode.toLowerCase().includes(search.toLowerCase());
      const matchStatus = statusFilter === 'ALL' || g.status === statusFilter;
      const matchCurrency = currencyFilter === 'ALL' || g.currency === currencyFilter;
      return matchText && matchStatus && matchCurrency;
    });
  }, [groups, search, statusFilter, currencyFilter]);

  const groupMembersList = useMemo(
    () =>
      members
        .filter((m) => activeGroup && m.groupId === activeGroup.id && m.status !== 'LEFT')
        .sort((a, b) => a.queuePosition - b.queuePosition),
    [members, activeGroup]
  );

  const approvedMembers = useMemo(
    () => groupMembersList.filter((m) => m.status === 'APPROVED'),
    [groupMembersList]
  );

  const groupRounds = useMemo(
    () =>
      rounds
        .filter((r) => activeGroup && r.groupId === activeGroup.id)
        .sort((a, b) => a.cycleNumber - b.cycleNumber || a.roundNumber - b.roundNumber),
    [rounds, activeGroup]
  );

  const cycleNumbers = useMemo(
    () => Array.from(new Set(groupRounds.map((r) => r.cycleNumber))).sort((a, b) => a - b),
    [groupRounds]
  );

  const visibleRounds = useMemo(
    () =>
      cycleFilter === 'ALL'
        ? groupRounds
        : groupRounds.filter((r) => String(r.cycleNumber) === cycleFilter),
    [groupRounds, cycleFilter]
  );

  const groupTxs = useMemo(
    () => transactions.filter((tx) => activeGroup && tx.groupId === activeGroup.id),
    [transactions, activeGroup]
  );

  const activeVote = useMemo(
    () => orderVotes.find((v) => activeGroup && v.groupId === activeGroup.id && v.status !== 'EXECUTED'),
    [orderVotes, activeGroup]
  );

  useEffect(() => {
    setCycleFilter('ALL');
  }, [activeGroup?.id]);

  useEffect(() => {
    if (!activeGroup) return;
    QRCode.toDataURL(`https://tontineplus.app/join/${activeGroup.inviteCode}`, {
      width: 180,
      margin: 1,
      color: { dark: '#1E3A8A', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [activeGroup?.inviteCode]);

  const isPresident = Boolean(
    activeGroup &&
      (user.role === 'SUPER_ADMIN' ||
        activeGroup.presidentId === user.id ||
        approvedMembers.some((m) => m.userId === user.id && m.groupRole === 'PRESIDENT'))
  );

  const isFinanceOfficer = Boolean(
    activeGroup &&
      (isPresident ||
        activeGroup.treasurerId === user.id ||
        approvedMembers.some((m) => m.userId === user.id && m.groupRole === 'TREASURER'))
  );

  function notify(type: 'ok' | 'err', text: string) {
    setFeedback({ type, text });
  }

  function openPayoutModal(r: TontineRound) {
    setModalError(null);
    setTreasurerPin('');
    setPresidentPin('');
    const enabled = providers.filter((p) => p.enabled);
    const phone = r.beneficiaryPhone || '';
    const preferred =
      phone.startsWith('+250')
        ? enabled.find((p) => p.id === 'MTN_DIRECT')
        : phone.startsWith('+225') || phone.startsWith('+221')
        ? enabled.find((p) => p.id === 'WAVE_DIRECT' || p.id === 'ORANGE_DIRECT')
        : enabled.find((p) => p.id === 'AIRTEL_DIRECT' || p.id === 'MPESA_DIRECT');
    setPayoutMethod((preferred || enabled[0])?.id || 'AIRTEL_DIRECT');
    setPayoutRound(r);
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setModalSubmitting(true);
    try {
      const res = await apiRequest<{ group: TontineGroup }>('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          description: newDesc,
          zone: newZone,
          currency: newCurrency,
          contributionAmount: Number(newAmount),
          frequency: newFreq,
          maxMembers: Number(newMaxMembers),
          orderType: newOrderType,
          penaltyPercent: Number(newPenaltyPct),
          rulesText: newRules,
          planId: newPlanId,
        }),
      });
      setShowCreateModal(false);
      setNewName('');
      setNewDesc('');
      await onRefreshData();
      onSelectGroup(res.group.id);
      notify('ok', t(lang, 'groupCreatedMsg', { name: res.group.name, code: res.group.inviteCode }));
    } catch (err) {
      setModalError(err instanceof Error ? err.message : t(lang, 'groupCreatedMsg', { name: '', code: '' }));
    } finally {
      setModalSubmitting(false);
    }
  }

  function openEditModal(g: TontineGroup) {
    setModalError(null);
    setEditName(g.name);
    setEditDesc(g.description);
    setEditZone(g.zone);
    setEditAmount(String(g.contributionAmount));
    setEditFreq(g.frequency);
    setEditMaxMembers(String(g.maxMembers));
    setEditPenaltyPct(String(g.penaltyPercent));
    setEditGraceDays(String(g.penaltyGraceDays));
    setEditWithdrawLimit(String(g.treasurerWithdrawalLimitUsd));
    setEditRules(g.rulesText);
    setEditAvatarUrl(g.avatarUrl || '');
    setShowEditModal(true);
  }

  function handleEditAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setEditAvatarUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleEditGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup) return;
    setModalError(null);
    setModalSubmitting(true);
    try {
      await apiRequest(`/api/groups/${activeGroup.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          description: editDesc,
          zone: editZone,
          contributionAmount: Number(editAmount),
          frequency: editFreq,
          maxMembers: Number(editMaxMembers),
          penaltyPercent: Number(editPenaltyPct),
          penaltyGraceDays: Number(editGraceDays),
          treasurerWithdrawalLimitUsd: Number(editWithdrawLimit),
          rulesText: editRules,
          avatarUrl: editAvatarUrl || undefined,
        }),
      });
      setShowEditModal(false);
      await onRefreshData();
      notify('ok', t(lang, 'groupUpdatedMsg', { name: editName }));
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Error');
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleToggleMemberChatBan(member: GroupMember) {
    if (!activeGroup) return;
    try {
      await apiRequest('/api/chat/moderate', {
        method: 'POST',
        body: JSON.stringify({
          groupId: activeGroup.id,
          targetUserId: member.userId,
          action: member.chatBanned ? 'UNBAN_USER' : 'BAN_USER',
        }),
      });
      await onRefreshData();
      notify(
        'ok',
        member.chatBanned
          ? t(lang, 'chatUnbannedMsg', { name: member.fullName })
          : t(lang, 'chatBannedMsg', { name: member.fullName })
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleAdminAssignCommitteeRole(
    memberUserId: string,
    groupRole: 'PRESIDENT' | 'TREASURER' | 'MEMBER'
  ) {
    if (!activeGroup) return;
    try {
      await apiRequest(`/api/admin/groups/${activeGroup.id}/committee`, {
        method: 'PATCH',
        body: JSON.stringify({ userId: memberUserId, groupRole, status: 'APPROVED' }),
      });
      await onRefreshData();
      notify('ok', t(lang, 'committeeRoleUpdatedMsg', { role: tRole(lang, groupRole) }));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleSaasSubscribe(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup) return;
    setSubSubmitting(true);
    try {
      await apiRequest('/api/saas/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          groupId: activeGroup.id,
          planId: subPlanChoice,
          method: subMethod,
          phone: user.phone,
          pin: subPin || undefined,
        }),
      });
      setSubPin('');
      await onRefreshData();
      notify('ok', t(lang, 'saasActivatedMsg', { plan: subPlanChoice, name: activeGroup.name }));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    } finally {
      setSubSubmitting(false);
    }
  }

  async function handleJoinGroup(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setModalSubmitting(true);
    try {
      const res = await apiRequest<{ groupName: string }>('/api/groups/join', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: inviteCodeInput }),
      });
      setShowJoinModal(false);
      setInviteCodeInput('');
      await onRefreshData();
      notify('ok', t(lang, 'joinSentMsg', { name: res.groupName }));
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Error');
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleStartCycle() {
    if (!activeGroup) return;
    try {
      await apiRequest(`/api/groups/${activeGroup.id}/cycles`, { method: 'POST' });
      await onRefreshData();
      notify('ok', t(lang, 'cycleGeneratedMsg'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleMoveOrder(memberId: string, dir: -1 | 1) {
    if (!activeGroup) return;
    const ids = approvedMembers.map((m) => m.id);
    const idx = ids.indexOf(memberId);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return;
    [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];

    try {
      await apiRequest(`/api/groups/${activeGroup.id}/order`, {
        method: 'PUT',
        body: JSON.stringify({ orderedMemberIds: ids }),
      });
      await onRefreshData();
      notify('ok', t(lang, 'orderUpdatedMsg'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleRandomDraw() {
    if (!activeGroup) return;
    setWheelDrawing(true);
    setTimeout(async () => {
      try {
        await apiRequest(`/api/groups/${activeGroup.id}/order/random`, { method: 'POST' });
        await onRefreshData();
        notify('ok', t(lang, 'randomDrawDoneMsg'));
      } catch (err) {
        notify('err', err instanceof Error ? err.message : 'Error');
      } finally {
        setWheelDrawing(false);
      }
    }, 900);
  }

  async function handleSubmitBid(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup) return;
    try {
      await apiRequest(`/api/groups/${activeGroup.id}/bids`, {
        method: 'POST',
        body: JSON.stringify({ bidAmount: Number(bidAmount) }),
      });
      setBidAmount('');
      await onRefreshData();
      notify('ok', t(lang, 'bidSubmittedMsg'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleVoteOrderChange() {
    if (!activeGroup) return;
    try {
      const res = await apiRequest<{ vote: OrderChangeVote }>(`/api/groups/${activeGroup.id}/order/vote`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Order reorganization request' }),
      });
      await onRefreshData();
      notify(
        'ok',
        t(lang, 'voteRecordedMsg', {
          votes: res.vote.voterIds.length,
          req: res.vote.requiredVotes,
          status: res.vote.status,
        })
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handlePinConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup || !pinAction) return;
    setModalError(null);
    setModalSubmitting(true);
    try {
      if (pinAction === 'LOCK_ORDER') {
        await apiRequest(`/api/groups/${activeGroup.id}/order/lock`, {
          method: 'POST',
          body: JSON.stringify({ pin: actionPin }),
        });
        notify('ok', t(lang, 'orderLockedMsgFeedback'));
      } else if (pinAction === 'DELETE_GROUP') {
        await apiRequest(`/api/groups/${activeGroup.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ pin: actionPin, reason: actionReason }),
        });
        onSelectGroup(null);
        notify('ok', t(lang, 'groupDeletedMsg'));
      }
      setPinAction(null);
      setActionPin('');
      setActionReason('');
      await onRefreshData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Error');
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleMemberDecision(memberId: string, decision: 'APPROVED' | 'REJECTED') {
    if (!activeGroup) return;
    try {
      await apiRequest(`/api/groups/${activeGroup.id}/members/${memberId}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reason: decision === 'REJECTED' ? 'Group criteria not met' : undefined,
        }),
      });
      await onRefreshData();
      notify('ok', decision === 'APPROVED' ? t(lang, 'memberApprovedMsg') : t(lang, 'memberRejectedMsg'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleLeaveGroup() {
    if (!activeGroup) return;
    try {
      await apiRequest(`/api/groups/${activeGroup.id}/leave`, { method: 'POST' });
      onSelectGroup(null);
      await onRefreshData();
      notify('ok', t(lang, 'leftGroupMsg'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handlePostponeRound(roundId: string) {
    try {
      const res = await apiRequest<{ postponed: boolean; votesCount: number; needed: number }>(
        `/api/rounds/${roundId}/postpone`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: 'Collective agreement (+7 days)', days: 7 }),
        }
      );
      await onRefreshData();
      notify(
        'ok',
        res.postponed
          ? t(lang, 'postponedMsg')
          : t(lang, 'postponeVoteMsg', { votes: res.votesCount, needed: res.needed })
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleDistributePot(e: React.FormEvent) {
    e.preventDefault();
    if (!payoutRound) return;
    setModalError(null);
    setModalSubmitting(true);
    try {
      await apiRequest(`/api/rounds/${payoutRound.id}/distribute`, {
        method: 'POST',
        body: JSON.stringify({
          method: payoutMethod,
          treasurerPin,
          presidentPin: presidentPin || undefined,
        }),
      });
      setPayoutRound(null);
      setTreasurerPin('');
      setPresidentPin('');
      await onRefreshData();
      notify(
        'ok',
        t(lang, 'potDistributedMsg', {
          num: payoutRound.roundNumber,
          name: payoutRound.beneficiaryName,
        })
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Error');
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleGroupStatusChange(status: 'PAUSED' | 'ACTIVE' | 'ARCHIVED' | 'BLOCKED') {
    if (!activeGroup) return;
    try {
      await apiRequest(`/api/groups/${activeGroup.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason: `Status updated by ${user.fullName}` }),
      });
      await onRefreshData();
      notify('ok', t(lang, 'groupStatusUpdatedMsg', { status: tGroupStatus(lang, status) }));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error');
    }
  }

  function copyCode(code: string) {
    navigator.clipboard?.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-4 backdrop-blur-md ${
            feedback.type === 'ok'
              ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-700 text-blue-900 dark:text-sky-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold underline">
            {t(lang, 'close')}
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'searchGroupPlaceholder')}
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <option value="ALL">{t(lang, 'allStatuses')}</option>
            <option value="ACTIVE">{tGroupStatus(lang, 'ACTIVE')}</option>
            <option value="PAUSED">{tGroupStatus(lang, 'PAUSED')}</option>
            <option value="ARCHIVED">{tGroupStatus(lang, 'ARCHIVED')}</option>
            <option value="BLOCKED">{tGroupStatus(lang, 'BLOCKED')}</option>
          </select>
          <select
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
            className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <option value="ALL">{t(lang, 'allCurrencies')}</option>
            <option value="USD">USD</option>
            <option value="CDF">CDF</option>
            <option value="RWF">RWF</option>
            <option value="FCFA">FCFA</option>
            <option value="XAF">XAF</option>
          </select>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setShowJoinModal(true);
            }}
            className="h-10 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            {t(lang, 'joinGroup')}
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setShowCreateModal(true);
            }}
            className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{t(lang, 'createGroup')}</span>
          </button>
        </div>
      </div>

      {/* Master-Detail Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Group List */}
        <div className="lg:col-span-4 space-y-3">
          {filteredGroups.length === 0 ? (
            <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-6 text-center text-sm text-slate-500">
              {t(lang, 'noMatchingGroups')}
            </div>
          ) : (
            filteredGroups.map((g) => {
              const isSelected = activeGroup?.id === g.id;
              const count = members.filter((m) => m.groupId === g.id && m.status === 'APPROVED').length;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onSelectGroup(g.id)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors backdrop-blur-md ${
                    isSelected
                      ? 'bg-blue-50/90 dark:bg-[#102A5C]/95 border-blue-600 dark:border-sky-400'
                      : 'bg-white/95 dark:bg-[#0B1D3D]/90 border-blue-200/80 dark:border-blue-800/60 hover:border-blue-400 dark:hover:border-blue-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {g.zone} · {tFrequency(lang, g.frequency)}
                    </span>
                    <span
                      className={`font-semibold shrink-0 ${
                        g.status === 'BLOCKED'
                          ? 'text-red-600'
                          : g.status === 'ACTIVE'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700'
                      }`}
                    >
                      {tGroupStatus(lang, g.status)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    {g.avatarUrl && (
                      <img
                        src={g.avatarUrl}
                        alt={g.name}
                        className="w-6 h-6 rounded-md object-cover shrink-0"
                      />
                    )}
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {g.name}
                    </h3>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-200 tabular-nums">
                      {formatMoney(g.contributionAmount, g.currency, displayCurrency, rates)}{' '}
                      {t(lang, 'perRound')}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {t(lang, 'membersCountLabel', { count, max: g.maxMembers })}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right: Active Group Detail */}
        {activeGroup && (
          <div className="lg:col-span-8 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl overflow-hidden">
            {/* Group Banner Header */}
            <div className="p-6 border-b border-blue-200/80 dark:border-blue-800/60 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                {activeGroup.avatarUrl && (
                  <img
                    src={activeGroup.avatarUrl}
                    alt={activeGroup.name}
                    className="w-12 h-12 rounded-xl object-cover border border-blue-200 dark:border-blue-700 shrink-0"
                  />
                )}
                <div className="space-y-1.5 min-w-0">
                  <div className="text-xs text-slate-500 dark:text-sky-200/75">
                    <span>{t(lang, 'cycleLabel', { num: activeGroup.currentCycleNumber })}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{t(lang, 'modeLabel', { mode: tOrderType(lang, activeGroup.orderType) })}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{t(lang, 'codeLabel', { code: activeGroup.inviteCode })}</span>
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {activeGroup.name}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {activeGroup.description}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isPresident && (
                  <button
                    type="button"
                    onClick={() => openEditModal(activeGroup)}
                    className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{t(lang, 'edit')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => copyCode(activeGroup.inviteCode)}
                  className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCode ? t(lang, 'copied') : activeGroup.inviteCode}</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportGroupStatementPdf(activeGroup, approvedMembers, groupRounds, groupTxs)}
                  className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t(lang, 'groupStatement')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPayModal(activeGroup.id)}
                  className="h-9 px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  {t(lang, 'payNow')}
                </button>
              </div>
            </div>

            {/* Sub-Tabs */}
            <div className="px-6 pt-3 border-b border-blue-200/80 dark:border-blue-800/60 flex items-center gap-6">
              {(['ROUNDS', 'MEMBERS', 'GOVERNANCE'] as const).map((tabKey) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setDetailTab(tabKey)}
                  className={`pb-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    detailTab === tabKey
                      ? 'border-blue-700 text-blue-700 dark:border-sky-400 dark:text-sky-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tabKey === 'ROUNDS'
                    ? t(lang, 'tabRoundsOrder', { count: groupRounds.length })
                    : tabKey === 'MEMBERS'
                    ? t(lang, 'tabMembers', { count: groupMembersList.length })
                    : t(lang, 'tabQrRules')}
                </button>
              ))}
            </div>

            <div className="p-6">
              {/* TAB 1: ROUNDS TIMELINE & ORDER MANAGEMENT */}
              {detailTab === 'ROUNDS' && (
                <div className="space-y-6">
                  {/* Order Management Toolbar */}
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {t(lang, 'beneficiaryOrderTitle', { type: tOrderType(lang, activeGroup.orderType) })}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 ml-2">
                        {activeGroup.orderLocked ? t(lang, 'orderLockedMsg') : t(lang, 'orderUnlockedMsg')}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isPresident && !activeGroup.orderLocked && (
                        <>
                          <button
                            type="button"
                            onClick={handleRandomDraw}
                            disabled={wheelDrawing}
                            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium flex items-center gap-1.5"
                          >
                            <Shuffle className={`w-3.5 h-3.5 ${wheelDrawing ? 'animate-spin' : ''}`} />
                            <span>{wheelDrawing ? t(lang, 'drawingDots') : t(lang, 'randomDraw')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setActionPin('');
                              setPinAction('LOCK_ORDER');
                            }}
                            className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-[#1D4ED8] text-white text-xs font-medium flex items-center gap-1.5"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>{t(lang, 'lockOrder')}</span>
                          </button>
                        </>
                      )}
                      {activeGroup.orderLocked && (
                        <button
                          type="button"
                          onClick={handleVoteOrderChange}
                          className="h-8 px-3 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-xs font-medium flex items-center gap-1.5"
                        >
                          <Vote className="w-3.5 h-3.5" />
                          <span>
                            {t(lang, 'voteReorg', {
                              votes: activeVote
                                ? `${activeVote.voterIds.length}/${activeVote.requiredVotes}`
                                : '50%+1',
                            })}
                          </span>
                        </button>
                      )}
                      {isPresident && (
                        <button
                          type="button"
                          onClick={handleStartCycle}
                          className="h-8 px-3 rounded-lg border border-blue-600 dark:border-sky-400 text-blue-700 dark:text-sky-300 text-xs font-semibold flex items-center gap-1.5"
                        >
                          <CalendarPlus className="w-3.5 h-3.5" />
                          <span>{t(lang, 'generateCycle')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Auction Bid bar if AUCTION */}
                  {activeGroup.orderType === 'AUCTION' && (
                    <form onSubmit={handleSubmitBid} className="flex items-center gap-2.5">
                      <Gavel className="w-4 h-4 text-amber-600 shrink-0" />
                      <input
                        type="number"
                        min="1"
                        value={bidAmount}
                        onChange={(e) => setBidAmount(e.target.value)}
                        placeholder={t(lang, 'bidPlaceholder', { currency: activeGroup.currency })}
                        className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      <button
                        type="submit"
                        className="h-9 px-3.5 rounded-lg bg-amber-600 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        {t(lang, 'placeBid')}
                      </button>
                    </form>
                  )}

                  {/* Reorderable Queue Strip (when unlocked & President) */}
                  {!activeGroup.orderLocked && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {t(lang, 'beneficiaryQueueTitle')}
                      </p>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                        {approvedMembers.map((m, idx) => (
                          <div key={m.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-3">
                              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 w-6">
                                #{m.queuePosition}
                              </span>
                              <span className="font-medium text-slate-900 dark:text-white">{m.fullName}</span>
                              {m.auctionBidAmount > 0 && (
                                <span className="font-mono text-amber-700 dark:text-amber-400">
                                  {t(lang, 'bidPrefix', {
                                    amount: m.auctionBidAmount,
                                    currency: activeGroup.currency,
                                  })}
                                </span>
                              )}
                            </div>
                            {isPresident && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveOrder(m.id, -1)}
                                  className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === approvedMembers.length - 1}
                                  onClick={() => handleMoveOrder(m.id, 1)}
                                  className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Vertical Rounds Timeline + Cycle History Filter */}
                  <div className="space-y-3">
                    {groupRounds.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                          {t(lang, 'cycleHistoryTitle', { count: visibleRounds.length })}
                        </span>
                        <select
                          value={cycleFilter}
                          onChange={(e) => setCycleFilter(e.target.value)}
                          aria-label={t(lang, 'filterByCycleLabel')}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                        >
                          <option value="ALL">{t(lang, 'allCycles', { count: cycleNumbers.length })}</option>
                          {cycleNumbers.map((c) => (
                            <option key={c} value={String(c)}>
                              {t(lang, 'cycleLabel', { num: c })}{' '}
                              {c === activeGroup.currentCycleNumber ? t(lang, 'currentCycleTag') : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {visibleRounds.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        {t(lang, 'noRoundsGenerated')}
                      </p>
                    ) : (
                      visibleRounds.map((r) => {
                        const pct = Math.min(100, Math.round((r.collectedAmount / Math.max(r.expectedAmount, 1)) * 100));
                        return (
                          <div
                            key={r.id}
                            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              {r.beneficiaryAvatar ? (
                                <img
                                  src={r.beneficiaryAvatar}
                                  alt={r.beneficiaryName}
                                  referrerPolicy="no-referrer"
                                  className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-sky-200 font-bold text-xs flex items-center justify-center shrink-0">
                                  T{r.roundNumber}
                                </div>
                              )}
                              <div className="min-w-0 space-y-1">
                                <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                  {t(lang, 'roundNumberLabel', { num: r.roundNumber })} — {r.beneficiaryName}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                  <span>{formatDate(r.dueDate, lang)}</span>
                                  <span aria-hidden="true"> · </span>
                                  <span>
                                    {formatMoney(r.collectedAmount, r.currency)} /{' '}
                                    {formatMoney(r.expectedAmount, r.currency)}
                                  </span>
                                  <span aria-hidden="true"> · </span>
                                  <span
                                    className={`font-semibold ${
                                      r.status === 'DISTRIBUTED' || r.status === 'COLLECTED'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : r.status === 'OVERDUE'
                                        ? 'text-red-500'
                                        : 'text-amber-600 dark:text-amber-400'
                                    }`}
                                  >
                                    {tRoundStatus(lang, r.status)}
                                  </span>
                                </div>
                                <div className="w-48 max-w-full h-1.5 bg-blue-100 dark:bg-blue-950 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#2563EB] rounded-full"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {(r.status === 'ACTIVE' || r.status === 'OVERDUE') && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onOpenPayModal(activeGroup.id, r.id)}
                                    className="h-8 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                                  >
                                    {t(lang, 'contributeShort')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handlePostponeRound(r.id)}
                                    className="h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-medium whitespace-nowrap shrink-0"
                                  >
                                    {t(lang, 'votePostpone', { count: r.postponeVotes.length })}
                                  </button>
                                </>
                              )}
                              {r.status === 'COLLECTED' && isFinanceOfficer && (
                                <button
                                  type="button"
                                  onClick={() => openPayoutModal(r)}
                                  className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  <span>{t(lang, 'distributePot')}</span>
                                </button>
                              )}
                              {r.status === 'COLLECTED' && !isFinanceOfficer && r.beneficiaryUserId === user.id && (
                                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  {t(lang, 'yourPotReady')}
                                </span>
                              )}
                              {r.status === 'DISTRIBUTED' && (
                                <div className="flex flex-wrap items-center gap-2">
                                  {r.beneficiaryUserId === user.id && (
                                    <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                      {t(lang, 'potReceivedBadge')}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => exportPayoutReceiptPdf(activeGroup, r)}
                                    className="h-8 px-3 rounded-lg border border-blue-200 dark:border-blue-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>{t(lang, 'payoutSlipPdf')}</span>
                                  </button>
                                  <a
                                    href={`https://wa.me/${(r.beneficiaryPhone || '').replace(/\D/g, '')}?text=${encodeURIComponent(
                                      buildPayoutSlipText(activeGroup, r, lang)
                                    )}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="h-8 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                    <span>{t(lang, 'shareWaBtn')}</span>
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: MEMBERS */}
              {detailTab === 'MEMBERS' && (
                <div className="space-y-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 pr-3">{t(lang, 'colRank')}</th>
                          <th className="py-2.5 pr-3">{t(lang, 'colMember')}</th>
                          <th className="py-2.5 pr-3">{t(lang, 'colRole')}</th>
                          <th className="py-2.5 pr-3 text-right">{t(lang, 'colTrust')}</th>
                          <th className="py-2.5 pr-3 text-right">{t(lang, 'colContributed')}</th>
                          <th className="py-2.5 pr-3 text-right">{t(lang, 'colReceived')}</th>
                          <th className="py-2.5 text-right">{t(lang, 'colActions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {groupMembersList.map((m) => (
                          <tr key={m.id} className="h-12">
                            <td className="py-2 pr-3 font-mono font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                              #{m.queuePosition}
                            </td>
                            <td className="py-2 pr-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{m.fullName}</div>
                              <div className="text-slate-500 font-mono">{m.phone}</div>
                            </td>
                            <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">
                              {tRole(lang, m.groupRole)} · {tMemberStatus(lang, m.status)}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono tabular-nums">
                              {m.trustScore}%
                            </td>
                            <td className="py-2 pr-3 text-right font-mono tabular-nums">
                              {formatMoney(m.totalContributedUsd, 'USD', displayCurrency, rates)}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono tabular-nums">
                              {formatMoney(m.totalReceivedUsd, 'USD', displayCurrency, rates)}
                            </td>
                            <td className="py-2 text-right">
                              <div className="inline-flex items-center gap-2 justify-end flex-wrap">
                                {user.role === 'SUPER_ADMIN' && m.status === 'APPROVED' && (
                                  <select
                                    value={m.groupRole}
                                    onChange={(e) =>
                                      handleAdminAssignCommitteeRole(
                                        m.userId,
                                        e.target.value as 'PRESIDENT' | 'TREASURER' | 'MEMBER'
                                      )
                                    }
                                    aria-label={`${t(lang, 'colRole')} ${m.fullName}`}
                                    className="h-7 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium"
                                  >
                                    <option value="PRESIDENT">{tRole(lang, 'PRESIDENT')}</option>
                                    <option value="TREASURER">{tRole(lang, 'TREASURER')}</option>
                                    <option value="MEMBER">{tRole(lang, 'MEMBER')}</option>
                                  </select>
                                )}
                                {isPresident && m.status === 'APPROVED' && m.userId !== user.id && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleMemberChatBan(m)}
                                    className={`px-2 py-1 rounded border text-[11px] font-medium ${
                                      m.chatBanned
                                        ? 'border-emerald-300 text-emerald-700'
                                        : 'border-amber-300 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    {m.chatBanned ? t(lang, 'unbanChat') : t(lang, 'muteChat')}
                                  </button>
                                )}
                                {m.status === 'PENDING' && isPresident ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleMemberDecision(m.id, 'APPROVED')}
                                      className="px-2.5 py-1 rounded bg-emerald-700 text-white font-medium inline-flex items-center gap-1"
                                    >
                                      <UserCheck className="w-3 h-3" />
                                      <span>{t(lang, 'validateBtn')}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMemberDecision(m.id, 'REJECTED')}
                                      className="px-2.5 py-1 rounded border border-red-300 text-red-700 font-medium inline-flex items-center gap-1"
                                    >
                                      <UserX className="w-3 h-3" />
                                      <span>{t(lang, 'rejectBtn')}</span>
                                    </button>
                                  </div>
                                ) : m.userId === user.id && m.status === 'APPROVED' ? (
                                  <button
                                    type="button"
                                    onClick={handleLeaveGroup}
                                    className="text-red-600 hover:underline font-medium"
                                  >
                                    {t(lang, 'leaveGroup')}
                                  </button>
                                ) : (
                                  <span className="text-slate-400">
                                    {m.hasReceivedMain ? t(lang, 'mainReceivedLabel') : t(lang, 'pendingLabel')}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB 3: QR INVITATION, RULES & GOVERNANCE */}
              {detailTab === 'GOVERNANCE' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                      <QrCode className="w-4 h-4 text-emerald-700" />
                      <span>{t(lang, 'qrAndWaTitle')}</span>
                    </div>
                    {qrDataUrl && (
                      <img
                        src={qrDataUrl}
                        alt={`QR Code ${activeGroup.inviteCode}`}
                        className="w-36 h-36 rounded-lg border border-slate-200 bg-white p-1"
                      />
                    )}
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t(lang, 'shareCodeHelp', { code: activeGroup.inviteCode })}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(
                          t(lang, 'waInviteMessage', {
                            name: activeGroup.name,
                            code: activeGroup.inviteCode,
                          })
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold"
                      >
                        <span>{t(lang, 'shareOnWa')}</span>
                      </a>
                      <a
                        href={`https://wa.me/${(adminContact?.whatsappNumber || '+243815988527').replace(/\D/g, '')}?text=${encodeURIComponent(
                          `${adminContact?.whatsappConditionsText || t(lang, 'waDefaultGreeting')}\n${activeGroup.name} (${activeGroup.inviteCode})`
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-blue-600 dark:border-sky-400 text-blue-700 dark:text-sky-300 text-xs font-semibold"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>
                          {t(lang, 'waAdminLabel')} ({adminContact?.whatsappNumber || '+243815988527'})
                        </span>
                      </a>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 space-y-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        {t(lang, 'groupRulesTitle')}
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                        {activeGroup.rulesText}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 pt-2">
                        {t(lang, 'groupRulesMeta', {
                          pct: activeGroup.penaltyPercent,
                          days: activeGroup.penaltyGraceDays,
                          limit: activeGroup.treasurerWithdrawalLimitUsd,
                        })}
                      </p>
                    </div>

                    {/* SaaS Subscription Panel */}
                    {(() => {
                      const sub = saasSubscriptions.find((s) => s.groupId === activeGroup.id);
                      const activePlan =
                        saasPlans.find((p) => p.id === (sub?.planId || activeGroup.planId || 'STARTER')) ||
                        saasPlans[0];
                      return (
                        <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 space-y-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {t(lang, 'saasSubLabel', {
                                plan: activePlan?.name || activeGroup.planId || 'Starter',
                              })}
                            </span>
                            <span className="font-mono font-semibold text-blue-700 dark:text-sky-400">
                              {tSubStatus(lang, sub?.status || activeGroup.subscriptionStatus || 'ACTIVE')} ·{' '}
                              {activePlan
                                ? t(lang, 'perMonthUsd', { price: activePlan.monthlyPriceUsd })
                                : ''}
                            </span>
                          </div>
                          {sub && (
                            <p className="text-[11px] text-slate-500 font-mono">
                              {t(lang, 'saasRenewalInfo', {
                                date: formatDate(sub.renewsAt, lang),
                                max: activePlan?.maxMembersPerGroup ?? activeGroup.maxMembers,
                              })}
                            </p>
                          )}
                          {isPresident && saasPlans.length > 0 && (
                            <form onSubmit={handleSaasSubscribe} className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                              <select
                                value={subPlanChoice}
                                onChange={(e) => setSubPlanChoice(e.target.value as SaasPlanId)}
                                className="h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs"
                              >
                                {saasPlans.map((pl) => (
                                  <option key={pl.id} value={pl.id}>
                                    {pl.name} ({t(lang, 'perMonthUsd', { price: pl.monthlyPriceUsd })})
                                  </option>
                                ))}
                              </select>
                              <select
                                value={subMethod}
                                onChange={(e) => setSubMethod(e.target.value as PaymentMethod)}
                                className="h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs"
                              >
                                {providers
                                  .filter((p) => p.enabled)
                                  .map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.label}
                                    </option>
                                  ))}
                              </select>
                              <div className="flex items-center gap-1.5">
                                {user.role !== 'SUPER_ADMIN' && (
                                  <input
                                    type="password"
                                    maxLength={4}
                                    value={subPin}
                                    onChange={(e) => setSubPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                                    placeholder="PIN"
                                    className="w-16 h-9 px-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs font-mono"
                                  />
                                )}
                                <button
                                  type="submit"
                                  disabled={subSubmitting}
                                  className="flex-1 h-9 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold disabled:opacity-60"
                                >
                                  {subSubmitting ? '...' : t(lang, 'activateSaas')}
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      );
                    })()}

                    {isPresident && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleGroupStatusChange(activeGroup.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED')
                          }
                          className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>
                            {activeGroup.status === 'PAUSED'
                              ? t(lang, 'reactivateBtn')
                              : t(lang, 'pauseGroupBtn')}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleGroupStatusChange(activeGroup.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED')
                          }
                          className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span>
                            {activeGroup.status === 'ARCHIVED'
                              ? t(lang, 'unarchiveBtn')
                              : t(lang, 'archiveBtn')}
                          </span>
                        </button>
                        {user.role === 'SUPER_ADMIN' && (
                          <button
                            type="button"
                            onClick={() =>
                              handleGroupStatusChange(activeGroup.status === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED')
                            }
                            className="h-9 px-3 rounded-lg border border-red-300 text-red-700 text-xs font-medium flex items-center gap-1.5"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>
                              {activeGroup.status === 'BLOCKED'
                                ? t(lang, 'unblockBtn')
                                : t(lang, 'blockGroupBtn')}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setActionPin('');
                            setActionReason('');
                            setPinAction('DELETE_GROUP');
                          }}
                          className="h-9 px-3 rounded-lg bg-red-600 text-white text-xs font-semibold flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t(lang, 'delete')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create Group Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateGroup}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {t(lang, 'newGroupTitle')}
            </h3>
            {modalError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {modalError}
              </div>
            )}
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t(lang, 'newGroupNamePlaceholder')}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <textarea
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder={t(lang, 'newGroupDescPlaceholder')}
              rows={2}
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={newZone}
                onChange={(e) => setNewZone(e.target.value)}
                placeholder={t(lang, 'zonePlaceholder')}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              <select
                value={newCurrency}
                onChange={(e) => setNewCurrency(e.target.value as CurrencyCode)}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                <option value="USD">USD ($)</option>
                <option value="CDF">CDF (FC)</option>
                <option value="RWF">RWF (FRw)</option>
                <option value="FCFA">FCFA</option>
                <option value="XAF">XAF</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <input
                type="number"
                required
                min="1"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                placeholder={t(lang, 'amountPlaceholder')}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              <select
                value={newFreq}
                onChange={(e) => setNewFreq(e.target.value as GroupFrequency)}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                <option value="WEEKLY">{tFrequency(lang, 'WEEKLY')}</option>
                <option value="BIWEEKLY">{tFrequency(lang, 'BIWEEKLY')}</option>
                <option value="MONTHLY">{tFrequency(lang, 'MONTHLY')}</option>
              </select>
              <input
                type="number"
                min="2"
                max="100"
                value={newMaxMembers}
                onChange={(e) => setNewMaxMembers(e.target.value)}
                placeholder={t(lang, 'maxMembersPlaceholder')}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={newOrderType}
                onChange={(e) => setNewOrderType(e.target.value as GroupOrderType)}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                <option value="FIXED">{tOrderType(lang, 'FIXED')}</option>
                <option value="RANDOM">{tOrderType(lang, 'RANDOM')}</option>
                <option value="AUCTION">{tOrderType(lang, 'AUCTION')}</option>
              </select>
              <input
                type="number"
                min="0"
                max="50"
                value={newPenaltyPct}
                onChange={(e) => setNewPenaltyPct(e.target.value)}
                placeholder={t(lang, 'penaltyPctPlaceholder')}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <select
              value={newPlanId}
              onChange={(e) => setNewPlanId(e.target.value as SaasPlanId)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            >
              {(saasPlans.length > 0
                ? saasPlans
                : [
                    { id: 'STARTER' as SaasPlanId, name: 'Starter Communauté', monthlyPriceUsd: 0, maxMembersPerGroup: 10 },
                    { id: 'PRO' as SaasPlanId, name: 'Tontine+ Pro SaaS', monthlyPriceUsd: 9, maxMembersPerGroup: 50 },
                    { id: 'ENTERPRISE' as SaasPlanId, name: 'Fédération / ONG', monthlyPriceUsd: 29, maxMembersPerGroup: 500 },
                  ]
              ).map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {t(lang, 'saasPlanOption', {
                    name: pl.name,
                    price: pl.monthlyPriceUsd,
                    max: pl.maxMembersPerGroup,
                  })}
                </option>
              ))}
            </select>
            <textarea
              value={newRules}
              onChange={(e) => setNewRules(e.target.value)}
              placeholder={t(lang, 'rulesPlaceholder')}
              rows={2}
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold"
              >
                {t(lang, 'createGroupSubmit')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Join Group Modal */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleJoinGroup}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {t(lang, 'joinGroupTitle')}
            </h3>
            <p className="text-xs text-slate-500">
              {t(lang, 'joinGroupHelp')}
            </p>
            {modalError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {modalError}
              </div>
            )}
            <input
              type="text"
              required
              value={inviteCodeInput}
              onChange={(e) => setInviteCodeInput(e.target.value)}
              placeholder="LIK-2026-GOMA"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono uppercase"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowJoinModal(false)}
                className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold"
              >
                {t(lang, 'sendRequestBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Distribute Pot Modal */}
      {payoutRound && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleDistributePot}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {t(lang, 'distributeModalTitle', { num: payoutRound.roundNumber })}
            </h3>
            {modalError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {modalError}
              </div>
            )}
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 text-xs space-y-1">
              <div>
                {t(lang, 'beneficiaryField')}{' '}
                <span className="font-semibold">{payoutRound.beneficiaryName}</span>
              </div>
              <div>
                {t(lang, 'phoneField')}{' '}
                <span className="font-mono">{payoutRound.beneficiaryPhone}</span>
              </div>
              <div>
                {t(lang, 'amountField')}{' '}
                <span className="font-mono font-bold text-emerald-700">
                  {formatMoney(payoutRound.collectedAmount, payoutRound.currency)}
                </span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{t(lang, 'disbursementChannel')}</label>
              <select
                value={payoutMethod}
                onChange={(e) => setPayoutMethod(e.target.value as PaymentMethod)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                {providers
                  .filter((p) => p.enabled)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {t(lang, 'confirmPinOfficer', {
                  role: user.role === 'TREASURER' ? tRole(lang, 'TREASURER') : tRole(lang, 'PRESIDENT'),
                })}
              </label>
              <input
                type="password"
                required
                maxLength={4}
                value={treasurerPin}
                onChange={(e) => setTreasurerPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tracking-widest"
              />
            </div>
            {!isPresident && (
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t(lang, 'presidentPinThreshold')}
                </label>
                <input
                  type="password"
                  maxLength={4}
                  value={presidentPin}
                  onChange={(e) => setPresidentPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tracking-widest"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setPayoutRound(null);
                }}
                className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={modalSubmitting}
                className="h-10 px-4 rounded-lg bg-amber-600 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${modalSubmitting ? 'animate-spin' : ''}`} />
                <span>{modalSubmitting ? t(lang, 'transferInProgress') : t(lang, 'confirmTransfer')}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PIN Confirmation Modal (Lock Order / Delete Group) */}
      {pinAction && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handlePinConfirm}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {pinAction === 'LOCK_ORDER' ? t(lang, 'lockOrderModalTitle') : t(lang, 'deleteGroupModalTitle')}
            </h3>
            {modalError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {modalError}
              </div>
            )}
            {pinAction === 'DELETE_GROUP' && (
              <input
                type="text"
                required
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder={t(lang, 'deleteReasonPlaceholder')}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            )}
            <input
              type="password"
              required
              maxLength={4}
              value={actionPin}
              onChange={(e) => setActionPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder={t(lang, 'yourPinPlaceholder')}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setPinAction(null);
                }}
                className="h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={modalSubmitting}
                className="h-9 px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold disabled:opacity-50"
              >
                {modalSubmitting ? t(lang, 'validating') : t(lang, 'confirm')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Group Modal */}
      {showEditModal && activeGroup && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleEditGroup}
            className="bg-white dark:bg-[#0B1D3D] border border-blue-200 dark:border-blue-800 rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {t(lang, 'editGroupModalTitle', { name: activeGroup.name })}
            </h3>
            {modalError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {modalError}
              </div>
            )}
            <div className="flex items-center gap-3 text-xs">
              {editAvatarUrl && (
                <img
                  src={editAvatarUrl}
                  alt={activeGroup.name}
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200"
                />
              )}
              <label className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer font-medium">
                <span>{t(lang, 'chooseGroupLogo')}</span>
                <input type="file" accept="image/*" onChange={handleEditAvatarUpload} className="hidden" />
              </label>
            </div>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder={t(lang, 'groupNamePlaceholder')}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <textarea
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder={t(lang, 'descPlaceholder')}
              rows={2}
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={editZone}
                onChange={(e) => setEditZone(e.target.value)}
                placeholder={t(lang, 'zonePlaceholder')}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              <select
                value={editFreq}
                onChange={(e) => setEditFreq(e.target.value as GroupFrequency)}
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                <option value="WEEKLY">{tFrequency(lang, 'WEEKLY')}</option>
                <option value="BIWEEKLY">{tFrequency(lang, 'BIWEEKLY')}</option>
                <option value="MONTHLY">{tFrequency(lang, 'MONTHLY')}</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">
                  {t(lang, 'contributionCurrencyLabel', { currency: activeGroup.currency })}
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">{t(lang, 'maxMembersLabel')}</label>
                <input
                  type="number"
                  min="2"
                  max="500"
                  value={editMaxMembers}
                  onChange={(e) => setEditMaxMembers(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">{t(lang, 'penaltyLabel')}</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  value={editPenaltyPct}
                  onChange={(e) => setEditPenaltyPct(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">{t(lang, 'graceDaysLabel')}</label>
                <input
                  type="number"
                  min="0"
                  max="30"
                  value={editGraceDays}
                  onChange={(e) => setEditGraceDays(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">{t(lang, 'treasurerLimitLabel')}</label>
                <input
                  type="number"
                  min="50"
                  value={editWithdrawLimit}
                  onChange={(e) => setEditWithdrawLimit(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
            </div>
            <textarea
              value={editRules}
              onChange={(e) => setEditRules(e.target.value)}
              placeholder={t(lang, 'internalRulesPlaceholder')}
              rows={2}
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={modalSubmitting}
                className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold disabled:opacity-50"
              >
                {modalSubmitting ? t(lang, 'saving') : t(lang, 'save')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
