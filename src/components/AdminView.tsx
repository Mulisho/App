import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  CreditCard,
  Download,
  Eye,
  Fingerprint,
  FolderSearch,
  KeyRound,
  Laptop,
  LogIn,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Sliders,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  UserX,
} from 'lucide-react';
import {
  formatDate,
  formatDateTime,
  getLocale,
  t,
  tGroupStatus,
  tMemberStatus,
  tPaymentStatus,
  tRole,
  tSubStatus,
} from '../i18n';
import { apiRequest } from '../services/api';
import { exportAnnualPlatformReportPdf } from '../services/pdf';
import type {
  AdminContactSettings,
  AdminUserDossier,
  ApiProviderLog,
  AuthPayload,
  CurrencyCode,
  ExchangeRate,
  GroupMember,
  LanguageCode,
  PaymentProviderConfig,
  PaymentTransaction,
  SaasPlan,
  SaasPlanId,
  SaasRevenueSummary,
  SaasSubscription,
  SaasSubscriptionStatus,
  SecurityLog,
  TontineGroup,
  TontineRound,
  User,
  UserRole,
  UserSession,
} from '../types';

interface AdminViewProps {
  user: User;
  lang: LanguageCode;
  rates: ExchangeRate[];
  providers: PaymentProviderConfig[];
  adminContact: AdminContactSettings | null;
  onRefreshData: () => Promise<void>;
  onUserUpdated: (u: User) => void;
  onSwitchAccount?: (payload: AuthPayload) => void;
}

type AdminSectionTab = 'SAAS' | 'ACCOUNTS' | 'OPERATORS' | 'LOGS' | 'FLUTTER';

export const AdminView: React.FC<AdminViewProps> = ({
  user,
  lang,
  rates,
  providers,
  adminContact,
  onRefreshData,
  onUserUpdated,
  onSwitchAccount,
}) => {
  const [adminTab, setAdminTab] = useState<AdminSectionTab>('SAAS');
  const [adminUsers, setAdminUsers] = useState<User[]>([]);
  const [adminGroups, setAdminGroups] = useState<TontineGroup[]>([]);
  const [adminMembers, setAdminMembers] = useState<GroupMember[]>([]);
  const [adminRounds, setAdminRounds] = useState<TontineRound[]>([]);
  const [adminTransactions, setAdminTransactions] = useState<PaymentTransaction[]>([]);
  const [allSessions, setAllSessions] = useState<UserSession[]>([]);
  const [saasPlans, setSaasPlans] = useState<SaasPlan[]>([]);
  const [saasSubscriptions, setSaasSubscriptions] = useState<SaasSubscription[]>([]);
  const [saasRevenue, setSaasRevenue] = useState<SaasRevenueSummary | null>(null);
  const [securityLogs, setSecurityLogs] = useState<SecurityLog[]>([]);
  const [providerLogs, setProviderLogs] = useState<ApiProviderLog[]>([]);
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [rateEdits, setRateEdits] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [accountSearch, setAccountSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [flutterFiles, setFlutterFiles] = useState<Array<{ path: string; content: string }>>([]);
  const [activeFlutterPath, setActiveFlutterPath] = useState<string>('lib/main.dart');
  const [flutterLoading, setFlutterLoading] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  // Admin Contact / WhatsApp edits
  const [adminPhoneEdit, setAdminPhoneEdit] = useState(adminContact?.adminPhone || '+243815988527');
  const [waNumberEdit, setWaNumberEdit] = useState(adminContact?.whatsappNumber || '+243815988527');
  const [waConditionsEdit, setWaConditionsEdit] = useState(
    adminContact?.whatsappConditionsText ||
      'Conditions Tontine+ : Cotisation à l’échéance, pénalité selon le règlement du groupe. Envoyez votre reçu ou demande d’adhésion ici.'
  );
  const [receiveAlertsEdit, setReceiveAlertsEdit] = useState(
    adminContact?.receivePaymentAlerts ?? true
  );
  const [savingContact, setSavingContact] = useState(false);

  // Full Account & Committee Dossier Modal
  const [dossier, setDossier] = useState<AdminUserDossier | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [editRole, setEditRole] = useState<UserRole>('MEMBER');
  const [editZone, setEditZone] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editTrust, setEditTrust] = useState('100');
  const [editPin, setEditPin] = useState('');
  const [dossierMsg, setDossierMsg] = useState<string | null>(null);

  useEffect(() => {
    if (adminContact) {
      setAdminPhoneEdit(adminContact.adminPhone);
      setWaNumberEdit(adminContact.whatsappNumber);
      setWaConditionsEdit(adminContact.whatsappConditionsText);
      setReceiveAlertsEdit(adminContact.receivePaymentAlerts);
    }
  }, [adminContact]);

  async function loadSecurityAndAdmin() {
    try {
      const sessRes = await apiRequest<{ sessions: UserSession[] }>('/api/auth/sessions');
      setSessions(sessRes.sessions);

      if (user.role === 'SUPER_ADMIN') {
        const adm = await apiRequest<{
          users: User[];
          groups: TontineGroup[];
          members: GroupMember[];
          rounds: TontineRound[];
          transactions: PaymentTransaction[];
          sessions: UserSession[];
          saasPlans: SaasPlan[];
          saasSubscriptions: SaasSubscription[];
          saasRevenue: SaasRevenueSummary;
          securityLogs: SecurityLog[];
          providerLogs: ApiProviderLog[];
        }>('/api/admin/overview');
        setAdminUsers(adm.users);
        setAdminGroups(adm.groups || []);
        setAdminMembers(adm.members || []);
        setAdminRounds(adm.rounds || []);
        setAdminTransactions(adm.transactions || []);
        setAllSessions(adm.sessions || []);
        setSaasPlans(adm.saasPlans || []);
        setSaasSubscriptions(adm.saasSubscriptions || []);
        setSaasRevenue(adm.saasRevenue || null);
        setSecurityLogs(adm.securityLogs);
        setProviderLogs(adm.providerLogs);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadSecurityAndAdmin();
  }, [user.role]);

  async function handleToggleBiometric() {
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/biometric', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !user.biometricEnabled }),
      });
      onUserUpdated(res.user);
      setFeedback(t(lang, res.user.biometricEnabled ? 'bioEnabledMsg' : 'bioDisabledMsg'));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleToggleTwoFactor() {
    try {
      const res = await apiRequest<{ user: User }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ twoFactorEnabled: !user.twoFactorEnabled }),
      });
      onUserUpdated(res.user);
      setFeedback(t(lang, res.user.twoFactorEnabled ? 'twoFaEnabledMsg' : 'twoFaDisabledMsg'));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      try {
        const res = await apiRequest<{ user: User }>('/api/auth/profile', {
          method: 'PATCH',
          body: JSON.stringify({ avatarUrl: reader.result }),
        });
        onUserUpdated(res.user);
        await onRefreshData();
        setFeedback(t(lang, 'avatarUpdatedMsg'));
      } catch (err) {
        setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
      }
    };
    reader.readAsDataURL(file);
  }

  async function loadFlutterBundle() {
    if (flutterFiles.length > 0) return;
    setFlutterLoading(true);
    try {
      const res = await apiRequest<{ files: Array<{ path: string; content: string }> }>(
        '/api/admin/flutter-bundle'
      );
      setFlutterFiles(res.files || []);
      if (res.files?.length) setActiveFlutterPath(res.files[0].path);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    } finally {
      setFlutterLoading(false);
    }
  }

  function downloadFile(filename: string, content: string) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.split('/').pop() || filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function copyFlutterCode(filePath: string, content: string) {
    navigator.clipboard?.writeText(content);
    setCopiedPath(filePath);
    setTimeout(() => setCopiedPath(null), 1800);
  }

  async function handleRevokeSession(id: string) {
    try {
      await apiRequest(`/api/auth/sessions/${id}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  const [testingId, setTestingId] = useState<string | null>(null);

  async function handleToggleProvider(
    p: PaymentProviderConfig,
    patch: Partial<PaymentProviderConfig>
  ) {
    try {
      await apiRequest(`/api/providers/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await onRefreshData();
      await loadSecurityAndAdmin();
      setFeedback(t(lang, 'providerUpdatedMsg', { label: p.label }));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleTestProvider(p: PaymentProviderConfig) {
    setTestingId(p.id);
    try {
      const res = await apiRequest<{
        result: { ok: boolean; mode: string; statusCode: number; message: string };
      }>(`/api/providers/${p.id}/test`, { method: 'POST' });
      await onRefreshData();
      await loadSecurityAndAdmin();
      setFeedback(`${p.label} [${res.result.mode}] : ${res.result.message}`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    } finally {
      setTestingId(null);
    }
  }

  async function handleSaveRate(currency: CurrencyCode) {
    const val = Number(rateEdits[currency]);
    if (!val || val <= 0) return;
    try {
      await apiRequest('/api/rates', {
        method: 'PATCH',
        body: JSON.stringify({ currency, rateToUsd: val }),
      });
      await onRefreshData();
      setFeedback(t(lang, 'rateUpdatedMsg', { currency }));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleToggleSuspend(targetId: string) {
    try {
      await apiRequest(`/api/admin/users/${targetId}/suspend`, { method: 'PATCH' });
      await loadSecurityAndAdmin();
      if (dossier && dossier.user.id === targetId) {
        await openUserDossier(targetId);
      }
      setFeedback(t(lang, 'userStatusUpdatedMsg'));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleSaveAdminContact(e: React.FormEvent) {
    e.preventDefault();
    setSavingContact(true);
    try {
      await apiRequest('/api/admin/contact', {
        method: 'PATCH',
        body: JSON.stringify({
          adminPhone: adminPhoneEdit,
          whatsappNumber: waNumberEdit,
          whatsappConditionsText: waConditionsEdit,
          receivePaymentAlerts: receiveAlertsEdit,
        }),
      });
      await onRefreshData();
      await loadSecurityAndAdmin();
      setFeedback(t(lang, 'adminContactUpdatedMsg'));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    } finally {
      setSavingContact(false);
    }
  }

  async function handleUpdateSaasSub(
    groupId: string,
    patch: { planId?: SaasPlanId; status?: SaasSubscriptionStatus; extendDays?: number }
  ) {
    try {
      await apiRequest(`/api/admin/saas/subscriptions/${groupId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await onRefreshData();
      await loadSecurityAndAdmin();
      setFeedback(t(lang, 'saasSubUpdatedMsg'));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleAdminToggleGroupBlock(g: TontineGroup) {
    try {
      const nextStatus = g.status === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED';
      await apiRequest(`/api/groups/${g.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, reason: 'Super Admin SaaS' }),
      });
      await onRefreshData();
      await loadSecurityAndAdmin();
      setFeedback(
        t(lang, 'groupStatusChangedAdmin', {
          name: g.name,
          status: tGroupStatus(lang, nextStatus),
        })
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function openUserDossier(targetId: string) {
    setDossierLoading(true);
    setDossierMsg(null);
    setEditPin('');
    try {
      const res = await apiRequest<AdminUserDossier>(`/api/admin/users/${targetId}/dossier`);
      setDossier(res);
      setEditRole(res.user.role);
      setEditZone(res.user.zone);
      setEditPhone(res.user.phone);
      setEditTrust(String(res.user.trustScore));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    } finally {
      setDossierLoading(false);
    }
  }

  async function handleSaveDossierUser(e: React.FormEvent) {
    e.preventDefault();
    if (!dossier) return;
    setDossierMsg(null);
    try {
      await apiRequest(`/api/admin/users/${dossier.user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: editRole,
          zone: editZone,
          phone: editPhone,
          trustScore: Number(editTrust),
          ...(editPin ? { newPin: editPin } : {}),
        }),
      });
      setEditPin('');
      await openUserDossier(dossier.user.id);
      await loadSecurityAndAdmin();
      setDossierMsg(t(lang, 'dossierUpdatedMsg'));
    } catch (err) {
      setDossierMsg(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleDossierQuickAction(patch: Record<string, unknown>, msg: string) {
    if (!dossier) return;
    try {
      await apiRequest(`/api/admin/users/${dossier.user.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await openUserDossier(dossier.user.id);
      await loadSecurityAndAdmin();
      setDossierMsg(msg);
    } catch (err) {
      setDossierMsg(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleDossierAssignGroupRole(
    groupId: string,
    groupRole: 'PRESIDENT' | 'TREASURER' | 'MEMBER'
  ) {
    if (!dossier) return;
    try {
      await apiRequest(`/api/admin/groups/${groupId}/committee`, {
        method: 'PATCH',
        body: JSON.stringify({ userId: dossier.user.id, groupRole, status: 'APPROVED' }),
      });
      await openUserDossier(dossier.user.id);
      await onRefreshData();
      await loadSecurityAndAdmin();
      setDossierMsg(t(lang, 'committeeRoleUpdatedMsg', { role: tRole(lang, groupRole) }));
    } catch (err) {
      setDossierMsg(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleAdminRevokeAnySession(sessionId: string) {
    try {
      await apiRequest(`/api/admin/sessions/${sessionId}`, { method: 'DELETE' });
      if (dossier) await openUserDossier(dossier.user.id);
      await loadSecurityAndAdmin();
    } catch (err) {
      setDossierMsg(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  async function handleImpersonateAccount(targetId: string) {
    try {
      const payload = await apiRequest<AuthPayload>(`/api/admin/impersonate/${targetId}`, {
        method: 'POST',
      });
      setDossier(null);
      if (onSwitchAccount) {
        onSwitchAccount(payload);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t(lang, 'actionFailedErr'));
    }
  }

  const filteredAccounts = useMemo(() => {
    return adminUsers.filter((u) => {
      const q = accountSearch.toLowerCase();
      const matchText =
        !q ||
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q) ||
        u.zone.toLowerCase().includes(q);
      const matchRole = roleFilter === 'ALL' || u.role === roleFilter;
      return matchText && matchRole;
    });
  }, [adminUsers, accountSearch, roleFilter]);

  const waDigits = (adminContact?.whatsappNumber || '+243815988527').replace(/\D/g, '');
  const waHref = `https://wa.me/${waDigits}?text=${encodeURIComponent(
    `${adminContact?.whatsappConditionsText || t(lang, 'waHelloAdmin')}\n(${t(lang, 'accountLabel')} : ${user.fullName} · ${user.phone})`
  )}`;

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline font-semibold">
            {t(lang, 'close')}
          </button>
        </div>
      )}

      {/* Personal Security & Device Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Fingerprint className="w-5 h-5 text-blue-700 dark:text-sky-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t(lang, 'personalSecurityTitle')}
            </h3>
          </div>
          <div className="flex items-center gap-3">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.fullName}
                className="w-12 h-12 rounded-full object-cover border border-blue-200 dark:border-blue-700"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-sky-200 font-bold flex items-center justify-center">
                {user.fullName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <label className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-blue-50 dark:hover:bg-blue-900/40">
              <Camera className="w-3.5 h-3.5 text-blue-700 dark:text-sky-400" />
              <span>{t(lang, 'changeAvatar')}</span>
              <input type="file" accept="image/*" onChange={handleAvatarChange} className="hidden" />
            </label>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
            <div>
              {t(lang, 'holderLabel')} <span className="font-semibold text-slate-900 dark:text-white">{user.fullName}</span>
            </div>
            <div>
              {t(lang, 'emailField')} <span className="font-mono">{user.email}</span>
            </div>
            <div>
              {t(lang, 'phoneField')} <span className="font-mono">{user.phone}</span>
            </div>
            <div>
              {t(lang, 'roleField')} <span className="font-semibold">{tRole(lang, user.role)}</span> · 2FA{' '}
              {user.twoFactorEnabled ? t(lang, 'activeLabel') : t(lang, 'standardLabel')}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleToggleBiometric}
              className="h-9 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-semibold flex items-center gap-2 hover:bg-blue-50 dark:hover:bg-blue-900/40"
            >
              <Fingerprint className="w-4 h-4 text-blue-700 dark:text-sky-400" />
              <span>
                {user.biometricEnabled ? t(lang, 'biometricActive') : t(lang, 'enableBiometric')}
              </span>
            </button>
            <button
              type="button"
              onClick={handleToggleTwoFactor}
              className="h-9 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-semibold flex items-center gap-2 hover:bg-blue-50 dark:hover:bg-blue-900/40"
            >
              <KeyRound className="w-4 h-4 text-blue-700 dark:text-sky-400" />
              <span>{user.twoFactorEnabled ? t(lang, 'twoFaSmsActive') : t(lang, 'enableTwoFaSms')}</span>
            </button>
          </div>

          <div className="pt-3 border-t border-blue-100 dark:border-blue-800/50 space-y-2 text-xs">
            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-blue-700 dark:text-sky-400" />
              <span>{t(lang, 'adminShort')} ({adminContact?.adminName || 'Thierry Mlisho Sambya'})</span>
            </div>
            <div className="text-slate-600 dark:text-slate-400 font-mono">
              {t(lang, 'mobileMoneyShort')} {adminContact?.adminPhone || '+243815988527'}
            </div>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>{t(lang, 'contactAdminWa')}</span>
            </a>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Laptop className="w-5 h-5 text-slate-500" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t(lang, 'activeSessionsTitle')}
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-60 overflow-y-auto">
            {sessions.map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white truncate">
                    {s.deviceLabel}
                  </div>
                  <div className="text-slate-500 font-mono">
                    {s.deviceFingerprint} · IP {s.ipAddress} ·{' '}
                    {formatDateTime(s.createdAt, lang)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevokeSession(s.id)}
                  className="text-red-600 hover:underline flex items-center gap-1 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t(lang, 'revokeBtn')}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Super Admin SaaS & Committee Full Access Console */}
      {user.role === 'SUPER_ADMIN' && (
        <div className="space-y-6">
          {/* Sub-navigation */}
          <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-2 flex flex-wrap gap-2">
            {(
              [
                { id: 'SAAS', label: t(lang, 'tabSaasRevenue'), icon: <Building2 className="w-4 h-4" /> },
                { id: 'ACCOUNTS', label: t(lang, 'tabAccountsCommittee'), icon: <Users className="w-4 h-4" /> },
                { id: 'OPERATORS', label: t(lang, 'tabOperatorsConfig'), icon: <Sliders className="w-4 h-4" /> },
                { id: 'LOGS', label: t(lang, 'tabLogs'), icon: <ShieldAlert className="w-4 h-4" /> },
                { id: 'FLUTTER', label: t(lang, 'tabFlutter'), icon: <Code2 className="w-4 h-4" /> },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setAdminTab(tab.id);
                  if (tab.id === 'FLUTTER') loadFlutterBundle();
                }}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors ${
                  adminTab === tab.id
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* TAB 1: SAAS REVENUE, PLANS & MULTI-TENANT GROUPS */}
          {adminTab === 'SAAS' && (
            <div className="space-y-6">
              {saasRevenue && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 space-y-1">
                    <div className="text-xs text-slate-500">{t(lang, 'saasMrrLabel')}</div>
                    <div className="text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {saasRevenue.mrrUsd} USD
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'saasSubsStats', {
                        active: saasRevenue.activeSubscriptionsCount,
                        trial: saasRevenue.trialCount,
                      })}
                    </div>
                  </div>
                  <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 space-y-1">
                    <div className="text-xs text-slate-500">{t(lang, 'saasArrLabel')}</div>
                    <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                      {saasRevenue.arrUsd} USD
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'saasPastDueStats', {
                        pastDue: saasRevenue.pastDueCount,
                        suspended: saasRevenue.suspendedCount,
                      })}
                    </div>
                  </div>
                  <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 space-y-1">
                    <div className="text-xs text-slate-500">{t(lang, 'saasTxFeeLabel')}</div>
                    <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                      {saasRevenue.transactionFeeVolumeUsd} USD
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'confirmedPaymentsCount', {
                        count: adminTransactions.filter((tx) => tx.status === 'PAID').length,
                      })}
                    </div>
                  </div>
                  <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 space-y-1">
                    <div className="text-xs text-slate-500">{t(lang, 'saasGlobalRevLabel')}</div>
                    <div className="text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {saasRevenue.totalPlatformRevenueUsd} USD
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'saasPlatformCounts', {
                        groups: adminGroups.length,
                        users: adminUsers.length,
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* SaaS Plans Catalog */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {saasPlans.map((pl) => (
                  <div
                    key={pl.id}
                    className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">{pl.name}</span>
                      <span className="font-mono font-bold text-blue-700 dark:text-sky-400">
                        {t(lang, 'perMonthUsd', { price: pl.monthlyPriceUsd })}
                      </span>
                    </div>
                    <p className="text-slate-500">{pl.tagline}</p>
                    <ul className="space-y-1 text-slate-600 dark:text-slate-300 pt-1">
                      {pl.features.map((f) => (
                        <li key={f} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-blue-700 dark:text-sky-400 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {/* Multi-tenant Groups SaaS & Committee Management Table */}
              <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-700" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {t(lang, 'saasGroupsTableTitle', { count: adminGroups.length })}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      exportAnnualPlatformReportPdf({
                        groups: adminGroups,
                        rounds: adminRounds,
                        transactions: adminTransactions,
                        rates,
                        displayCurrency: 'USD',
                        saasRevenue,
                      })
                    }
                    className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t(lang, 'annualReportPdf')}</span>
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2.5 px-4">{t(lang, 'colGroupZone')}</th>
                        <th className="py-2.5 px-4">{t(lang, 'colCommittee')}</th>
                        <th className="py-2.5 px-4">{t(lang, 'colSaasPlan')}</th>
                        <th className="py-2.5 px-4">{t(lang, 'colSubStatus')}</th>
                        <th className="py-2.5 px-4 text-right">{t(lang, 'colAdminActions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {adminGroups.map((g) => {
                        const sub = saasSubscriptions.find((s) => s.groupId === g.id);
                        const pres = adminUsers.find((u) => u.id === g.presidentId);
                        const tres = adminUsers.find((u) => u.id === g.treasurerId);
                        const memCount = adminMembers.filter(
                          (m) => m.groupId === g.id && m.status === 'APPROVED'
                        ).length;
                        return (
                          <tr key={g.id}>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">{g.name}</div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {g.zone} · {t(lang, 'membersCountLabel', { count: memCount, max: g.maxMembers })} · {tGroupStatus(lang, g.status)}
                              </div>
                            </td>
                            <td className="py-3 px-4 space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-slate-500">{t(lang, 'presShort')}</span>
                                {pres ? (
                                  <button
                                    type="button"
                                    onClick={() => openUserDossier(pres.id)}
                                    className="font-semibold text-blue-700 dark:text-sky-400 hover:underline"
                                  >
                                    {pres.fullName}
                                  </button>
                                ) : (
                                  <span>—</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-slate-500">{t(lang, 'tresShort')}</span>
                                {tres ? (
                                  <button
                                    type="button"
                                    onClick={() => openUserDossier(tres.id)}
                                    className="font-semibold text-blue-700 dark:text-sky-400 hover:underline"
                                  >
                                    {tres.fullName}
                                  </button>
                                ) : (
                                  <span>—</span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <select
                                value={sub?.planId || g.planId || 'STARTER'}
                                onChange={(e) =>
                                  handleUpdateSaasSub(g.id, { planId: e.target.value as SaasPlanId })
                                }
                                className="h-8 px-2 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs font-medium"
                              >
                                <option value="STARTER">Starter (0$)</option>
                                <option value="PRO">Pro (9$/m)</option>
                                <option value="ENTERPRISE">Enterprise (29$/m)</option>
                              </select>
                            </td>
                            <td className="py-3 px-4">
                              <div className="space-y-1">
                                <select
                                  value={sub?.status || g.subscriptionStatus || 'ACTIVE'}
                                  onChange={(e) =>
                                    handleUpdateSaasSub(g.id, {
                                      status: e.target.value as SaasSubscriptionStatus,
                                    })
                                  }
                                  className="h-8 px-2 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs font-mono"
                                >
                                  <option value="ACTIVE">{tSubStatus(lang, 'ACTIVE')}</option>
                                  <option value="TRIAL">{tSubStatus(lang, 'TRIAL')}</option>
                                  <option value="PAST_DUE">{tSubStatus(lang, 'PAST_DUE')}</option>
                                  <option value="SUSPENDED">{tSubStatus(lang, 'SUSPENDED')}</option>
                                </select>
                                {sub && (
                                  <div className="text-[10px] text-slate-400 font-mono">
                                    {t(lang, 'dueShort', { date: sub.renewsAt })}
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleUpdateSaasSub(g.id, { extendDays: 30 })}
                                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 font-medium"
                              >
                                {t(lang, 'plus30Days')}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdminToggleGroupBlock(g)}
                                className={`px-2.5 py-1 rounded font-semibold inline-flex items-center gap-1 ${
                                  g.status === 'BLOCKED'
                                    ? 'bg-emerald-700 text-white'
                                    : 'border border-red-300 text-red-700'
                                }`}
                              >
                                <Ban className="w-3 h-3" />
                                <span>{g.status === 'BLOCKED' ? t(lang, 'unblockBtn') : t(lang, 'blockBtn')}</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: FULL ACCESS TO ALL ACCOUNTS & COMMITTEE MEMBERS */}
          {adminTab === 'ACCOUNTS' && (
            <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {t(lang, 'accountsFullAccessTitle', { count: filteredAccounts.length })}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t(lang, 'accountsFullAccessSubtitle')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={accountSearch}
                      onChange={(e) => setAccountSearch(e.target.value)}
                      placeholder={t(lang, 'searchAccountPlaceholder')}
                      className="h-9 pl-8 pr-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs"
                    />
                  </div>
                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value)}
                    className="h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs"
                  >
                    <option value="ALL">{t(lang, 'allRoles')}</option>
                    <option value="SUPER_ADMIN">{tRole(lang, 'SUPER_ADMIN')}</option>
                    <option value="PRESIDENT">{tRole(lang, 'PRESIDENT')}</option>
                    <option value="TREASURER">{tRole(lang, 'TREASURER')}</option>
                    <option value="MEMBER">{tRole(lang, 'MEMBER')}</option>
                    <option value="GUEST">{tRole(lang, 'GUEST')}</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2.5 pr-3">{t(lang, 'colAccountContact')}</th>
                      <th className="py-2.5 pr-3">{t(lang, 'colRoleScore')}</th>
                      <th className="py-2.5 pr-3">{t(lang, 'colGroupsCommittee')}</th>
                      <th className="py-2.5 pr-3">{t(lang, 'colSessions')}</th>
                      <th className="py-2.5 text-right">{t(lang, 'colAdminAccess')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredAccounts.map((u) => {
                      const uMemberships = adminMembers.filter((m) => m.userId === u.id);
                      const uSessionsCount = allSessions.filter((s) => s.userId === u.id).length;
                      return (
                        <tr key={u.id}>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {u.fullName}{' '}
                              {u.isSuspended && (
                                <span className="text-red-600 font-mono text-[10px]">{t(lang, 'suspendedTag')}</span>
                              )}
                            </div>
                            <div className="font-mono text-slate-500 text-[11px]">
                              {u.email} · {u.phone}
                            </div>
                            <div className="text-slate-400 text-[11px]">{u.zone}</div>
                          </td>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {tRole(lang, u.role)}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {t(lang, 'trustInline', { score: u.trustScore })} ·{' '}
                              {u.isVerified ? t(lang, 'verifiedLabel') : t(lang, 'unverifiedLabel')}
                            </div>
                          </td>
                          <td className="py-3 pr-3">
                            {uMemberships.length === 0 ? (
                              <span className="text-slate-400">{t(lang, 'noGroupLabel')}</span>
                            ) : (
                              <div className="space-y-0.5 text-[11px]">
                                {uMemberships.map((m) => {
                                  const grp = adminGroups.find((g) => g.id === m.groupId);
                                  return (
                                    <div key={m.id} className="text-slate-700 dark:text-slate-300">
                                      <span className="font-semibold">{tRole(lang, m.groupRole)}</span> ·{' '}
                                      {grp?.name || m.groupId}{' '}
                                      <span className="text-slate-400">({tMemberStatus(lang, m.status)})</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {t(lang, 'activeSessionsCount', { count: uSessionsCount })}
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                              <button
                                type="button"
                                onClick={() => openUserDossier(u.id)}
                                className="px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 font-semibold inline-flex items-center gap-1 hover:bg-blue-50 dark:hover:bg-blue-900/40"
                              >
                                <FolderSearch className="w-3.5 h-3.5 text-blue-700 dark:text-sky-400" />
                                <span>{t(lang, 'dossierBtn')}</span>
                              </button>
                              {u.id !== user.id && (
                                <button
                                  type="button"
                                  onClick={() => handleImpersonateAccount(u.id)}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold inline-flex items-center gap-1"
                                >
                                  <LogIn className="w-3.5 h-3.5" />
                                  <span>{t(lang, 'accessAccountBtn')}</span>
                                </button>
                              )}
                              {u.email !== 'mlishomsambyathierry@gmail.com' && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleSuspend(u.id)}
                                  className={`px-2.5 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1 ${
                                    u.isSuspended
                                      ? 'bg-emerald-700 text-white'
                                      : 'border border-red-300 text-red-700'
                                  }`}
                                >
                                  {u.isSuspended ? (
                                    <UserCheck className="w-3.5 h-3.5" />
                                  ) : (
                                    <UserX className="w-3.5 h-3.5" />
                                  )}
                                  <span>{u.isSuspended ? t(lang, 'reactivateBtn') : t(lang, 'suspendBtn')}</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: ADMIN PHONE/WA, EXCHANGE RATES & PUBLIC OPERATOR APIs */}
          {adminTab === 'OPERATORS' && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveAdminContact}
                className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-emerald-700" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {t(lang, 'adminPhoneWaSectionTitle')}
                    </h3>
                  </div>
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>{t(lang, 'openWaAdmin')}</span>
                  </a>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-medium mb-1">
                      {t(lang, 'adminPhoneInputLabel')}
                    </label>
                    <input
                      type="tel"
                      required
                      value={adminPhoneEdit}
                      onChange={(e) => setAdminPhoneEdit(e.target.value)}
                      placeholder="+243815988527"
                      className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">
                      {t(lang, 'adminWaInputLabel')}
                    </label>
                    <input
                      type="tel"
                      required
                      value={waNumberEdit}
                      onChange={(e) => setWaNumberEdit(e.target.value)}
                      placeholder="+243815988527"
                      className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block font-medium mb-1">
                    {t(lang, 'waConditionsInputLabel')}
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={waConditionsEdit}
                    onChange={(e) => setWaConditionsEdit(e.target.value)}
                    className="w-full p-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs"
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={receiveAlertsEdit}
                      onChange={(e) => setReceiveAlertsEdit(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-700"
                    />
                    <span>{t(lang, 'receiveAlertsCheckbox')}</span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingContact}
                    className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {savingContact ? t(lang, 'saving') : t(lang, 'saveAdminWaBtn')}
                  </button>
                </div>
              </form>

              <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-emerald-700" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {t(lang, 'exchangeRatesTitle')}
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  {rates.map((r) => (
                    <div
                      key={r.currency}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                    >
                      <div className="font-bold text-slate-900 dark:text-white">
                        {r.currency} ({r.symbol})
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {t(lang, 'currentRateLabel', {
                          rate: r.rateToUsd,
                          date: formatDate(r.updatedAt, lang),
                        })}
                      </div>
                      {r.currency !== 'USD' && (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="any"
                            value={rateEdits[r.currency] ?? String(r.rateToUsd)}
                            onChange={(e) =>
                              setRateEdits((prev) => ({ ...prev, [r.currency]: e.target.value }))
                            }
                            className="w-full h-8 px-2 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveRate(r.currency)}
                            className="h-8 px-2.5 rounded bg-[#1D4ED8] text-white font-semibold shrink-0"
                          >
                            OK
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-700" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {t(lang, 'publicApisTitle')}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    {t(lang, 'publicApisHint')}
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2.5 px-4">{t(lang, 'colOperatorUrl')}</th>
                        <th className="py-2.5 px-4">{t(lang, 'colKeysWebhook')}</th>
                        <th className="py-2.5 px-4">{t(lang, 'colFees')}</th>
                        <th className="py-2.5 px-4">{t(lang, 'colMode')}</th>
                        <th className="py-2.5 px-4 text-right">{t(lang, 'colTestStatus')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {providers.map((p) => {
                        const activeBase = p.environment === 'live' ? p.baseUrlLive : p.baseUrlSandbox;
                        return (
                          <tr key={p.id}>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">{p.label}</div>
                              <div className="text-[11px] font-mono text-slate-500 truncate max-w-[260px]">
                                {activeBase || p.endpointSummary}
                              </div>
                              {p.lastTestResult && (
                                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5 truncate max-w-[280px]">
                                  {p.lastTestResult}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-[11px]">
                              {p.requiredEnvVars && p.requiredEnvVars.length > 0 ? (
                                <div className="space-y-0.5">
                                  <div
                                    className={`font-semibold ${
                                      p.hasCredentials
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {p.hasCredentials
                                      ? t(lang, 'keysDetected')
                                      : t(lang, 'sandboxMissingKeys', {
                                          vars: p.missingEnvVars?.join(', ') || '',
                                        })}
                                  </div>
                                  {p.webhookPath && (
                                    <div className="font-mono text-slate-500">
                                      Webhook : {p.webhookPath}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-500">{t(lang, 'internalValidation')}</span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums">{p.feePercent}%</td>
                            <td className="py-3 px-4">
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleProvider(p, {
                                    environment: p.environment === 'sandbox' ? 'live' : 'sandbox',
                                  })
                                }
                                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 font-mono text-[11px]"
                              >
                                {p.environment}
                              </button>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                              {p.category !== 'MANUAL' && (
                                <button
                                  type="button"
                                  disabled={testingId === p.id}
                                  onClick={() => handleTestProvider(p)}
                                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                                >
                                  {testingId === p.id ? t(lang, 'testingDots') : t(lang, 'testApiBtn')}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleProvider(p, { enabled: !p.enabled })}
                                className={`px-3 py-1 rounded font-semibold ${
                                  p.enabled
                                    ? 'bg-emerald-700 text-white'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600'
                                }`}
                              >
                                {p.enabled ? t(lang, 'activeLabel') : t(lang, 'disabledLabel')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: SECURITY & API AUDIT LOGS */}
          {adminTab === 'LOGS' && (
            <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {t(lang, 'auditLogsTitle', { count: securityLogs.length + providerLogs.length })}
                </h3>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
                  {securityLogs.map((log) => (
                    <div key={log.id} className="py-2">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span
                          className={`font-semibold ${
                            log.severity === 'CRITICAL'
                              ? 'text-red-600'
                              : log.severity === 'WARNING'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {log.action}
                        </span>
                        <span className="text-slate-400 tabular-nums">
                          {formatDateTime(log.createdAt, lang)}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5">{log.details}</p>
                    </div>
                  ))}
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
                  {providerLogs.map((pl) => (
                    <div key={pl.id} className="py-2">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                          <Activity className="w-3 h-3 text-emerald-600" />
                          {pl.provider} · {pl.action} ({pl.statusCode} · {pl.mode})
                        </span>
                        <span className="text-slate-400">{pl.txId}</span>
                      </div>
                      <p className="text-slate-500 mt-0.5">{pl.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: FLUTTER 3-FILE ARCHITECTURE & POSTGRESQL SQL */}
          {adminTab === 'FLUTTER' && (
            <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Code2 className="w-4 h-4 text-emerald-700" />
                    <span>{t(lang, 'flutterTitle')}</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t(lang, 'flutterSubtitle')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFlutterFiles([]);
                    loadFlutterBundle();
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${flutterLoading ? 'animate-spin' : ''}`} />
                  <span>{t(lang, 'refreshBtn')}</span>
                </button>
              </div>

              {flutterLoading ? (
                <p className="text-xs text-slate-500 py-8 text-center">{t(lang, 'loadingFlutter')}</p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {flutterFiles.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => setActiveFlutterPath(f.path)}
                        className={`h-8 px-3 rounded-lg font-mono text-xs font-semibold border ${
                          activeFlutterPath === f.path
                            ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                            : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {f.path}
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const selected = flutterFiles.find((f) => f.path === activeFlutterPath);
                    if (!selected) return null;
                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-slate-500">
                            {selected.path} ·{' '}
                            {t(lang, 'charsCount', {
                              count: selected.content.length.toLocaleString(getLocale(lang)),
                            })}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyFlutterCode(selected.path, selected.content)}
                              className="h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5"
                            >
                              {copiedPath === selected.path ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedPath === selected.path ? t(lang, 'copied') : t(lang, 'copy')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadFile(selected.path, selected.content)}
                              className="h-8 px-3 rounded-lg bg-[#1D4ED8] text-white font-semibold flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{t(lang, 'downloadBtn')}</span>
                            </button>
                          </div>
                        </div>
                        <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[460px] overflow-y-auto leading-relaxed">
                          <code>{selected.content || t(lang, 'emptyFileComment')}</code>
                        </pre>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full Account & Committee Member Dossier Modal */}
      {(dossier || dossierLoading) && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-2xl max-w-3xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            {dossierLoading || !dossier ? (
              <p className="text-sm text-slate-500 py-6 text-center">{t(lang, 'loadingDossier')}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Eye className="w-5 h-5 text-emerald-700" />
                      <span>{t(lang, 'fullDossierTitle', { name: dossier.user.fullName })}</span>
                    </h3>
                    <p className="text-xs text-slate-500 font-mono mt-0.5">
                      {dossier.user.email} · {dossier.user.phone} · {t(lang, 'roleField')}{' '}
                      {tRole(lang, dossier.user.role)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {dossier.user.id !== user.id && (
                      <button
                        type="button"
                        onClick={() => handleImpersonateAccount(dossier.user.id)}
                        className="h-9 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>{t(lang, 'accessThisAccount')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDossier(null)}
                      className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                    >
                      {t(lang, 'close')}
                    </button>
                  </div>
                </div>

                {dossierMsg && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
                    {dossierMsg}
                  </div>
                )}

                {/* Account Edit Form */}
                <form onSubmit={handleSaveDossierUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div>
                    <label className="block font-medium mb-1">{t(lang, 'platformRoleLabel')}</label>
                    <select
                      value={editRole}
                      onChange={(e) => setEditRole(e.target.value as UserRole)}
                      className="w-full h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530]"
                    >
                      <option value="SUPER_ADMIN">{tRole(lang, 'SUPER_ADMIN')}</option>
                      <option value="PRESIDENT">{tRole(lang, 'PRESIDENT')}</option>
                      <option value="TREASURER">{tRole(lang, 'TREASURER')}</option>
                      <option value="MEMBER">{tRole(lang, 'MEMBER')}</option>
                      <option value="GUEST">{tRole(lang, 'GUEST')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">{t(lang, 'phoneE164Label')}</label>
                    <input
                      type="tel"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">{t(lang, 'zonePlaceholder')}</label>
                    <input
                      type="text"
                      value={editZone}
                      onChange={(e) => setEditZone(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">{t(lang, 'trustScorePctLabel')}</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={editTrust}
                      onChange={(e) => setEditTrust(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">{t(lang, 'newPinOptLabel')}</label>
                    <input
                      type="password"
                      maxLength={4}
                      value={editPin}
                      onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder={t(lang, 'digits4Placeholder')}
                      className="w-full h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleDossierQuickAction({ unlockAccount: true }, t(lang, 'accountUnlockedMsg'))
                        }
                        className="h-8 px-2.5 rounded border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
                      >
                        <Unlock className="w-3 h-3" />
                        <span>{t(lang, 'unlockFailedAttempts')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleDossierQuickAction(
                            { isVerified: !dossier.user.isVerified },
                            t(lang, 'verificationUpdatedMsg')
                          )
                        }
                        className="h-8 px-2.5 rounded border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                        <span>{dossier.user.isVerified ? t(lang, 'verifiedLabel') : t(lang, 'markVerified')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleDossierQuickAction(
                            { twoFactorEnabled: !dossier.user.twoFactorEnabled },
                            t(lang, 'twoFaUpdatedMsg')
                          )
                        }
                        className="h-8 px-2.5 rounded border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>
                          2FA : {dossier.user.twoFactorEnabled ? t(lang, 'activeLabel') : t(lang, 'inactiveLabel')}
                        </span>
                      </button>
                    </div>
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-lg bg-[#1D4ED8] text-white font-semibold"
                    >
                      {t(lang, 'saveChangesBtn')}
                    </button>
                  </div>
                </form>

                {/* Committee Memberships */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {t(lang, 'dossierCommitteesTitle', { count: dossier.memberships.length })}
                  </h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl text-xs">
                    {dossier.memberships.length === 0 ? (
                      <p className="p-3 text-slate-500">{t(lang, 'noAssociatedGroup')}</p>
                    ) : (
                      dossier.memberships.map((m) => (
                        <div key={m.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {m.groupName} ({m.groupZone})
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {t(lang, 'dossierMemberStats', {
                                status: tMemberStatus(lang, m.status),
                                pos: m.queuePosition,
                                contributed: m.totalContributedUsd,
                                received: m.totalReceivedUsd,
                              })}
                            </div>
                          </div>
                          <select
                            value={m.groupRole}
                            onChange={(e) =>
                              handleDossierAssignGroupRole(
                                m.groupId,
                                e.target.value as 'PRESIDENT' | 'TREASURER' | 'MEMBER'
                              )
                            }
                            className="h-8 px-2.5 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] font-semibold"
                          >
                            <option value="PRESIDENT">{t(lang, 'committeePresidentOpt')}</option>
                            <option value="TREASURER">{t(lang, 'committeeTreasurerOpt')}</option>
                            <option value="MEMBER">{t(lang, 'role_MEMBER')}</option>
                          </select>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Transactions & Sessions */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {t(lang, 'dossierTxTitle', { count: dossier.transactions.length })}
                    </h4>
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                      {dossier.transactions.length === 0 ? (
                        <p className="p-3 text-slate-500">{t(lang, 'noTxShort')}</p>
                      ) : (
                        dossier.transactions.map((tx) => (
                          <div key={tx.id} className="p-2.5 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold">{tx.groupName} · T{tx.roundNumber}</div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {tx.providerTxId} · {tPaymentStatus(lang, tx.status)}
                              </div>
                            </div>
                            <span className="font-mono font-bold tabular-nums">
                              {tx.amount} {tx.currency}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {t(lang, 'dossierSessionsTitle', { count: dossier.sessions.length })}
                    </h4>
                    <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                      {dossier.sessions.length === 0 ? (
                        <p className="p-3 text-slate-500">{t(lang, 'noActiveSession')}</p>
                      ) : (
                        dossier.sessions.map((s) => (
                          <div key={s.id} className="p-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{s.deviceLabel}</div>
                              <div className="font-mono text-[11px] text-slate-500 truncate">
                                IP {s.ipAddress} · {formatDate(s.createdAt, lang)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAdminRevokeAnySession(s.id)}
                              className="text-red-600 hover:underline shrink-0"
                            >
                              {t(lang, 'revokeBtn')}
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
