import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Coins,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { AuthView } from './components/AuthView';
import { DashboardView } from './components/DashboardView';
import { GroupsView } from './components/GroupsView';
import { PaymentsView } from './components/PaymentsView';
import { ChatView } from './components/ChatView';
import { AdminView } from './components/AdminView';
import { AnimatedBubbles } from './components/AnimatedBubbles';
import { apiRequest, tokenVault } from './services/api';
import { t, tRole } from './i18n';
import type {
  AdminContactSettings,
  AppNotification,
  AuthPayload,
  ChatMessage,
  CurrencyCode,
  ExchangeRate,
  GroupMember,
  LanguageCode,
  OrderChangeVote,
  PaymentProviderConfig,
  PaymentTransaction,
  SaasPlan,
  SaasSubscription,
  TontineGroup,
  TontineRound,
  User,
} from './types';

type ActiveTab = 'DASHBOARD' | 'GROUPS' | 'PAYMENTS' | 'CHAT' | 'ADMIN';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [impersonatedBy, setImpersonatedBy] = useState<User | null>(null);
  const [lang, setLang] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem('tontine_lang');
      if (saved === 'fr' || saved === 'en' || saved === 'sw' || saved === 'ln') return saved;
    } catch {
      // ignore storage access issues
    }
    return 'fr';
  });
  const [displayCurrency, setDisplayCurrency] = useState<CurrencyCode>('USD');
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('DASHBOARD');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  // Domain state fetched from server
  const [rates, setRates] = useState<ExchangeRate[]>([]);
  const [groups, setGroups] = useState<TontineGroup[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [rounds, setRounds] = useState<TontineRound[]>([]);
  const [orderVotes, setOrderVotes] = useState<OrderChangeVote[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [providers, setProviders] = useState<PaymentProviderConfig[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [adminContact, setAdminContact] = useState<AdminContactSettings | null>(null);
  const [saasPlans, setSaasPlans] = useState<SaasPlan[]>([]);
  const [saasSubscriptions, setSaasSubscriptions] = useState<SaasSubscription[]>([]);
  const [showNotifPanel, setShowNotifPanel] = useState(false);

  // Payment modal state
  const [payModalInit, setPayModalInit] = useState<{
    open: boolean;
    groupId?: string;
    roundId?: string;
  }>({ open: false });

  // WebSocket real-time state
  const wsRef = useRef<WebSocket | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [incomingMessage, setIncomingMessage] = useState<ChatMessage | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('tontine_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const refreshData = useCallback(async () => {
    if (!tokenVault.accessToken) return;
    try {
      const [ratesRes, groupsRes, payRes, provRes, notifRes, contactRes, saasRes] = await Promise.all([
        apiRequest<{ rates: ExchangeRate[] }>('/api/rates'),
        apiRequest<{
          groups: TontineGroup[];
          members: GroupMember[];
          rounds: TontineRound[];
          orderVotes: OrderChangeVote[];
        }>('/api/groups'),
        apiRequest<{ transactions: PaymentTransaction[] }>('/api/payments'),
        apiRequest<{ providers: PaymentProviderConfig[] }>('/api/providers'),
        apiRequest<{ notifications: AppNotification[] }>('/api/notifications'),
        apiRequest<{ adminContact: AdminContactSettings }>('/api/admin/contact'),
        apiRequest<{ plans: SaasPlan[]; subscriptions: SaasSubscription[] }>('/api/saas/plans'),
      ]);
      setRates(ratesRes.rates);
      setGroups(groupsRes.groups);
      setMembers(groupsRes.members);
      setRounds(groupsRes.rounds);
      setOrderVotes(groupsRes.orderVotes || []);
      setTransactions(payRes.transactions);
      setProviders(provRes.providers);
      setNotifications(notifRes.notifications);
      setAdminContact(contactRes.adminContact);
      setSaasPlans(saasRes.plans || []);
      setSaasSubscriptions(saasRes.subscriptions || []);
    } catch {
      // Ignore transient fetch errors
    }
  }, []);

  // Connect WebSocket with auto-reconnect
  useEffect(() => {
    if (!user || !tokenVault.accessToken) return;
    let cancelled = false;
    let reconnectTimer: number | undefined;

    function connect() {
      if (cancelled || !tokenVault.accessToken) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(tokenVault.accessToken)}`
      );
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        refreshData();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type: string; payload: unknown };
          if (msg.type === 'chat:message' || msg.type === 'chat:message_updated') {
            setIncomingMessage(msg.payload as ChatMessage);
          } else if (msg.type === 'round:updated' || msg.type === 'payment:updated' || msg.type === 'group:updated') {
            refreshData();
          } else if (msg.type === 'admin_contact:updated') {
            setAdminContact(msg.payload as AdminContactSettings);
          } else if (msg.type === 'notification:new') {
            setNotifications((prev) => [msg.payload as AppNotification, ...prev]);
          } else if (msg.type === 'presence:update') {
            const p = msg.payload as { onlineUserIds: string[] };
            setOnlineUserIds(p.onlineUserIds);
          } else if (msg.type === 'typing:update') {
            const p = msg.payload as { userId: string; fullName: string; isTyping: boolean };
            if (p.userId !== user?.id) {
              setTypingUsers((prev) => {
                const copy = { ...prev };
                if (p.isTyping) copy[p.userId] = p.fullName;
                else delete copy[p.userId];
                return copy;
              });
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    }

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [user?.id, refreshData]);

  function handleEmitSocket(payload: Record<string, unknown>) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }

  function handleAuthenticated(payload: AuthPayload) {
    setUser(payload.user);
    setImpersonatedBy(payload.impersonatedBy || null);
    setActiveTab('DASHBOARD');
    refreshData();
  }

  function handleSwitchAccount(payload: AuthPayload) {
    wsRef.current?.close();
    tokenVault.setAuth(payload);
    setUser(payload.user);
    setImpersonatedBy(payload.impersonatedBy || null);
    setSelectedGroupId(null);
    setActiveTab(payload.impersonatedBy ? 'DASHBOARD' : 'ADMIN');
    refreshData();
  }

  async function handleExitImpersonation() {
    try {
      const payload = await apiRequest<AuthPayload>('/api/admin/impersonate/exit', {
        method: 'POST',
      });
      handleSwitchAccount(payload);
    } catch {
      // ignore
    }
  }

  function handleLogout() {
    wsRef.current?.close();
    tokenVault.clear();
    setUser(null);
    setImpersonatedBy(null);
    setSelectedGroupId(null);
    setPayModalInit({ open: false });
    setGroups([]);
    setMembers([]);
    setRounds([]);
    setOrderVotes([]);
    setTransactions([]);
    setProviders([]);
    setNotifications([]);
    setAdminContact(null);
    setSaasPlans([]);
    setSaasSubscriptions([]);
    setOnlineUserIds([]);
    setTypingUsers({});
    setIncomingMessage(null);
  }

  async function markAllNotifsRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  }

  if (!user) {
    return (
      <AuthView
        lang={lang}
        onChangeLang={setLang}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: 'DASHBOARD', label: t(lang, 'navDashboard'), icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'GROUPS', label: t(lang, 'navGroups'), icon: <Users className="w-4 h-4" /> },
    { id: 'PAYMENTS', label: t(lang, 'navPayments'), icon: <Coins className="w-4 h-4" /> },
    { id: 'CHAT', label: t(lang, 'navChat'), icon: <MessageSquare className="w-4 h-4" /> },
    {
      id: 'ADMIN',
      label: user.role === 'SUPER_ADMIN' ? t(lang, 'navAdmin') : t(lang, 'navSecurity'),
      icon: <ShieldCheck className="w-4 h-4" />,
    },
  ];

  const activeNavTitle = navItems.find((n) => n.id === activeTab)?.label || 'Tontine+';

  return (
    <div className="relative min-h-screen bg-[#EFF6FF] dark:bg-[#040D1E] text-slate-900 dark:text-slate-100 flex overflow-x-hidden">
      <AnimatedBubbles />
      {/* Desktop Sidebar */}
      <aside className="relative z-10 hidden md:flex w-64 shrink-0 flex-col justify-between bg-white/95 dark:bg-[#081734]/92 backdrop-blur-md border-r border-blue-200/80 dark:border-blue-800/60 p-4">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2 pt-1">
            <img
              src="/src/assets/images/tontine_brand_emblem_1796584889183.jpg"
              alt="Tontine+"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-cover border border-blue-200 dark:border-blue-700"
            />
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
                Tontine+
              </div>
              <div className="text-[11px] text-slate-500 dark:text-sky-300/75 truncate">
                Tontine-Likilimba-Thierry
              </div>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full h-11 px-3 rounded-lg flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'bg-blue-50 dark:bg-blue-600/25 text-blue-800 dark:text-sky-300 font-semibold border border-blue-200/70 dark:border-blue-500/30'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-blue-50/70 dark:hover:bg-blue-900/40 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* Sidebar Controls: Language, Currency, Theme, User */}
        <div className="space-y-4 pt-4 border-t border-blue-200/70 dark:border-blue-800/60">
          <div className="space-y-2">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 px-1">
              {t(lang, 'langAndCurrencyLabel')}
            </label>
            <div className="grid grid-cols-4 gap-1 bg-blue-50 dark:bg-[#0B1D3D] p-0.5 rounded-lg border border-blue-100 dark:border-blue-800/50">
              {(['fr', 'en', 'sw', 'ln'] as LanguageCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`py-1 text-[11px] font-semibold rounded-md transition-colors ${
                    lang === code
                      ? 'bg-white dark:bg-[#1D4ED8] text-blue-700 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={displayCurrency}
                onChange={(e) => setDisplayCurrency(e.target.value as CurrencyCode)}
                className="flex-1 h-9 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#0B1D3D] text-xs font-mono"
              >
                <option value="USD">USD ($)</option>
                <option value="CDF">CDF (FC)</option>
                <option value="RWF">RWF (FRw)</option>
                <option value="FCFA">FCFA</option>
                <option value="XAF">XAF</option>
              </select>
              <button
                type="button"
                onClick={() => setDarkMode(!darkMode)}
                className="h-9 w-9 rounded-lg border border-blue-200 dark:border-blue-800 bg-white/80 dark:bg-[#0B1D3D] flex items-center justify-center text-slate-600 dark:text-sky-300"
                title={t(lang, 'toggleThemeTitle')}
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-blue-100 dark:border-blue-800/60">
            <div className="flex items-center gap-2.5 min-w-0">
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.fullName}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-blue-200 dark:border-blue-700 shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#1D4ED8] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {user.firstName[0]}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{user.fullName}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {tRole(lang, user.role)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title={t(lang, 'logout')}
              className="p-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-500 hover:text-red-600 shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 pb-20 md:pb-0">
        {/* Clean 3-Zone Top Header Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#081734]/90 backdrop-blur-md border-b border-blue-200/80 dark:border-blue-800/60 px-4 sm:px-6 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-base font-bold text-slate-900 dark:text-white truncate whitespace-nowrap shrink-0">
              {activeNavTitle}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-6 text-xs font-medium text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setActiveTab('DASHBOARD')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              {t(lang, 'navDashboard')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('GROUPS')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              {t(lang, 'navGroups')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('PAYMENTS')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              {t(lang, 'navPayments')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('CHAT')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              {t(lang, 'navChat')}
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => {
                setShowNotifPanel(!showNotifPanel);
                if (!showNotifPanel && unreadNotifs > 0) markAllNotifsRead();
              }}
              className="relative h-9 w-9 rounded-lg border border-blue-200 dark:border-blue-800 flex items-center justify-center text-slate-600 dark:text-sky-200"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifs > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadNotifs}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('PAYMENTS');
                setPayModalInit({ open: true, groupId: selectedGroupId || groups[0]?.id });
              }}
              className="h-9 px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-xs"
            >
              {t(lang, 'payNow')}
            </button>

            {showNotifPanel && (
              <div className="absolute right-0 top-12 w-80 max-w-[90vw] bg-white/95 dark:bg-[#0B1D3D]/95 backdrop-blur-md border border-blue-200 dark:border-blue-800 rounded-xl shadow-lg p-4 z-50 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>{t(lang, 'notificationsLabel')}</span>
                  <button
                    type="button"
                    onClick={() => setShowNotifPanel(false)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  >
                    {t(lang, 'close')}
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto text-xs">
                  {notifications.length === 0 ? (
                    <p className="py-4 text-slate-500 text-center">{t(lang, 'noNotifications')}</p>
                  ) : (
                    notifications.slice(0, 10).map((n) => (
                      <div key={n.id} className="py-2.5 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {n.title}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">{n.channel}</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-400">{n.body}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Admin Support Impersonation Banner */}
        {impersonatedBy && (
          <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-amber-900 dark:text-amber-200 font-medium">
              {t(lang, 'impersonationBanner', { admin: impersonatedBy.fullName })}{' '}
              <span className="font-bold">{user.fullName}</span> ({tRole(lang, user.role)})
            </div>
            <button
              type="button"
              onClick={handleExitImpersonation}
              className="h-7 px-3 rounded-lg bg-amber-900 text-white font-semibold hover:bg-amber-950 shrink-0"
            >
              {t(lang, 'exitImpersonation')}
            </button>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
          {activeTab === 'DASHBOARD' && (
            <DashboardView
              user={user}
              lang={lang}
              displayCurrency={displayCurrency}
              rates={rates}
              groups={groups}
              members={members}
              rounds={rounds}
              transactions={transactions}
              onNavigate={(tab, gid) => {
                if (gid) setSelectedGroupId(gid);
                setActiveTab(tab);
              }}
              onOpenPayModal={(groupId, roundId) => {
                setActiveTab('PAYMENTS');
                setPayModalInit({ open: true, groupId, roundId });
              }}
            />
          )}

          {activeTab === 'GROUPS' && (
            <GroupsView
              user={user}
              lang={lang}
              displayCurrency={displayCurrency}
              rates={rates}
              groups={groups}
              members={members}
              rounds={rounds}
              transactions={transactions}
              orderVotes={orderVotes}
              providers={providers}
              adminContact={adminContact}
              saasPlans={saasPlans}
              saasSubscriptions={saasSubscriptions}
              selectedGroupId={selectedGroupId}
              onSelectGroup={setSelectedGroupId}
              onRefreshData={refreshData}
              onOpenPayModal={(groupId, roundId) => {
                setActiveTab('PAYMENTS');
                setPayModalInit({ open: true, groupId, roundId });
              }}
            />
          )}

          {activeTab === 'PAYMENTS' && (
            <PaymentsView
              user={user}
              lang={lang}
              displayCurrency={displayCurrency}
              rates={rates}
              groups={groups}
              members={members}
              rounds={rounds}
              transactions={transactions}
              providers={providers}
              adminContact={adminContact}
              payModalInit={payModalInit}
              onClosePayModal={() => setPayModalInit({ open: false })}
              onOpenPayModal={(groupId, roundId) =>
                setPayModalInit({ open: true, groupId, roundId })
              }
              onRefreshData={refreshData}
            />
          )}

          {activeTab === 'CHAT' && (
            <ChatView
              user={user}
              lang={lang}
              wsConnected={wsConnected}
              onlineUserIds={onlineUserIds}
              typingUsers={typingUsers}
              incomingMessage={incomingMessage}
              onEmitSocket={handleEmitSocket}
              onOpenPayModal={(groupId) => {
                setActiveTab('PAYMENTS');
                setPayModalInit({ open: true, groupId });
              }}
            />
          )}

          {activeTab === 'ADMIN' && (
            <AdminView
              user={user}
              lang={lang}
              rates={rates}
              providers={providers}
              adminContact={adminContact}
              onRefreshData={refreshData}
              onUserUpdated={setUser}
              onSwitchAccount={handleSwitchAccount}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb Zone, <=15% height, >=44px touch targets) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 dark:bg-[#081734]/95 backdrop-blur-md border-t border-blue-200/80 dark:border-blue-800/60 grid grid-cols-5 items-center">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === item.id
                ? 'text-blue-700 dark:text-sky-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {item.icon}
            <span className="truncate max-w-[68px]">{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
