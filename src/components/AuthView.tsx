import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Fingerprint,
  Globe,
  KeyRound,
  Lock,
  MessageCircle,
  Phone,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { apiRequest, tokenVault } from '../services/api';
import { LANGUAGE_LABELS, t } from '../i18n';
import { AnimatedBubbles } from './AnimatedBubbles';
import type { AdminContactSettings, AuthPayload, CurrencyCode, ExchangeRate, LanguageCode } from '../types';

interface PublicOverview {
  appName: string;
  officialName: string;
  slogan: string;
  stats: {
    activeGroupsCount: number;
    totalMembersCount: number;
    supportedCountries: string[];
    supportedOperatorsCount: number;
  };
  rates: ExchangeRate[];
  adminContact?: AdminContactSettings;
  sampleGroups: Array<{
    id: string;
    name: string;
    zone: string;
    currency: CurrencyCode;
    contributionAmount: number;
    frequency: string;
    orderType: string;
    status: string;
  }>;
}

interface AuthViewProps {
  lang: LanguageCode;
  onChangeLang: (l: LanguageCode) => void;
  onAuthenticated: (payload: AuthPayload) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  lang,
  onChangeLang,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'RESET_PIN'>('LOGIN');
  const [overview, setOverview] = useState<PublicOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Login form + 2FA challenge
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [twoFaTempToken, setTwoFaTempToken] = useState<string | null>(null);
  const [twoFaPhone, setTwoFaPhone] = useState<string>('');
  const [twoFaCode, setTwoFaCode] = useState('');

  // Register form
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('+243');
  const [email, setEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [pin, setPin] = useState('');
  const [zone, setZone] = useState('Goma, RDC');
  const [regAvatarUrl, setRegAvatarUrl] = useState<string | undefined>(undefined);
  const [regAvatarName, setRegAvatarName] = useState<string | null>(null);
  const [otpPendingTarget, setOtpPendingTarget] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [simulatedOtpHint, setSimulatedOtpHint] = useState<string | null>(null);
  const [pendingAuth, setPendingAuth] = useState<AuthPayload | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Reset PIN form
  const [resetId, setResetId] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetNewPin, setResetNewPin] = useState('');
  const [resetStep, setResetStep] = useState<'REQUEST' | 'CONFIRM'>('REQUEST');

  useEffect(() => {
    fetch('/api/public/overview')
      .then((r) => r.json())
      .then((d: PublicOverview) => setOverview(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const tmr = window.setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(tmr);
  }, [resendCooldown]);

  function handleAvatarFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setRegAvatarName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setRegAvatarUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleResendOtp(target: string, purpose: 'VERIFY' | '2FA') {
    if (resendCooldown > 0 || !target) return;
    setError(null);
    try {
      const res = await apiRequest<{ simulatedOtp: string }>('/api/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ target, purpose }),
      });
      setSimulatedOtpHint(res.simulatedOtp);
      setResendCooldown(60);
      setInfo(t(lang, 'otpResentMsg'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'otpResentErr'));
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const payload = await apiRequest<AuthPayload>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          password,
          deviceFingerprint: tokenVault.deviceFingerprint,
          deviceLabel: navigator.userAgent.slice(0, 48),
        }),
      });
      if (payload.requires2FA && payload.tempToken) {
        setTwoFaTempToken(payload.tempToken);
        setTwoFaPhone(payload.user.phone);
        setSimulatedOtpHint(payload.simulatedOtp || null);
        setResendCooldown(60);
        setInfo(t(lang, 'twoFaRequiredInfo'));
        return;
      }
      tokenVault.setAuth(payload);
      onAuthenticated(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'loginError'));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify2FA(e: React.FormEvent) {
    e.preventDefault();
    if (!twoFaTempToken) return;
    setError(null);
    setLoading(true);
    try {
      const payload = await apiRequest<AuthPayload>('/api/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ tempToken: twoFaTempToken, code: twoFaCode }),
      });
      tokenVault.setAuth(payload);
      onAuthenticated(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'invalid2faErr'));
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const payload = await apiRequest<AuthPayload>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          firstName,
          middleName,
          lastName,
          phone,
          email,
          password: regPassword,
          pin,
          zone,
          avatarUrl: regAvatarUrl,
        }),
      });
      tokenVault.setAuth(payload);
      setPendingAuth(payload);
      setOtpPendingTarget(payload.user.phone);
      setSimulatedOtpHint(payload.simulatedOtp || null);
      setResendCooldown(60);
      setInfo(t(lang, 'accountCreatedInfo'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'registerError'));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!otpPendingTarget) return;
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ target: otpPendingTarget, code: otpCode }),
      });
      if (pendingAuth) {
        pendingAuth.user.isVerified = true;
        onAuthenticated(pendingAuth);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'invalidOtpErr'));
    } finally {
      setLoading(false);
    }
  }

  async function handleSendResetOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ simulatedOtp: string }>('/api/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ target: resetId, purpose: 'RESET_PIN' }),
      });
      setSimulatedOtpHint(res.simulatedOtp);
      setResetStep('CONFIRM');
      setInfo(t(lang, 'resetOtpSentInfo'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'resetOtpError'));
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmResetPin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/api/auth/reset-pin', {
        method: 'POST',
        body: JSON.stringify({
          identifier: resetId,
          otpCode: resetOtp,
          newPin: resetNewPin,
        }),
      });
      setInfo(t(lang, 'pinUpdatedInfo'));
      setMode('LOGIN');
      setResetStep('REQUEST');
    } catch (err) {
      setError(err instanceof Error ? err.message : t(lang, 'resetError'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-[#EFF6FF] dark:bg-[#040D1E] flex flex-col overflow-x-hidden">
      <AnimatedBubbles />
      {/* Clean 3-Zone Top Header */}
      <header className="relative z-10 w-full border-b border-blue-200/80 dark:border-blue-800/60 bg-white/95 dark:bg-[#081734]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <img
              src="/src/assets/images/tontine_brand_emblem_1796584889183.jpg"
              alt="Logo Tontine+"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-cover border border-blue-200 dark:border-blue-700"
            />
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              {t(lang, 'appName')}
            </span>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-sky-200/75">
            <span>Tontine-Likilimba-Thierry</span>
            <span aria-hidden="true">·</span>
            <span>{t(lang, 'authHeaderRegions')}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Globe className="w-4 h-4 text-slate-400 hidden sm:block" />
            <div className="flex items-center bg-blue-50 dark:bg-[#0B1D3D] p-0.5 rounded-lg border border-blue-100 dark:border-blue-800/60">
              {(['fr', 'en', 'sw', 'ln'] as LanguageCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onChangeLang(code)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    lang === code
                      ? 'bg-white dark:bg-[#1D4ED8] text-blue-700 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Main Split Editorial Layout */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Editorial Hero & Live Platform Summary */}
        <section className="lg:col-span-7 flex flex-col justify-between gap-6">
          <div className="relative rounded-2xl overflow-hidden border border-blue-200/80 dark:border-blue-800/60 min-h-[340px] lg:flex-1 flex flex-col justify-end bg-[#040D1E]">
            <img
              src="/src/assets/images/hero_community_goma_1796584888585.jpg"
              alt={t(lang, 'authHeroAlt')}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#040D1E]/95 via-[#081B3A]/60 to-blue-950/25" />
            <div className="relative p-6 sm:p-8 text-white max-w-2xl">
              <p className="text-xs font-medium tracking-wide text-sky-300 mb-2">
                {t(lang, 'slogan')}
              </p>
              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight leading-tight text-balance mb-3">
                {t(lang, 'authHeroTitle')}
              </h1>
              <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
                {t(lang, 'authHeroSubtitle')}
              </p>
            </div>
          </div>

          {/* 4-column quantitative bar directly beneath hero */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-5">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'authMetricGroups')}</p>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                {overview ? overview.stats.activeGroupsCount : '3'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'authMetricMembers')}</p>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                {overview ? overview.stats.totalMembersCount : '7'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'authMetricChannels')}</p>
              <p className="text-xl font-bold text-blue-700 dark:text-sky-400 tabular-nums mt-1">
                {overview ? overview.stats.supportedOperatorsCount : '11'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t(lang, 'authMetricLangs')}</p>
              <p className="text-xl font-bold text-slate-900 dark:text-white mt-1">
                {Object.keys(LANGUAGE_LABELS).length}
              </p>
            </div>
          </div>
        </section>

        {/* Right Auth Card */}
        <section className="lg:col-span-5 bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
          <div>
            {/* Segmented Control */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-blue-50 dark:bg-[#071530] rounded-xl mb-6 border border-blue-100 dark:border-blue-800/60">
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setError(null);
                  setOtpPendingTarget(null);
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'LOGIN'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t(lang, 'signIn')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('REGISTER');
                  setError(null);
                  setOtpPendingTarget(null);
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'REGISTER'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t(lang, 'register')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('RESET_PIN');
                  setError(null);
                  setOtpPendingTarget(null);
                }}
                className={`py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'RESET_PIN'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t(lang, 'authForgotPin')}
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {info && (
              <div className="mb-4 p-3 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-sky-300">
                {info}
              </div>
            )}

            {mode === 'LOGIN' && !twoFaTempToken && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {t(lang, 'loginTitle')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {t(lang, 'loginSubtitle')}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t(lang, 'emailOrPhone')}
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={t(lang, 'emailOrPhonePlaceholder')}
                    className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t(lang, 'password')}
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <Lock className="w-4 h-4" />
                  <span>{loading ? t(lang, 'verifying') : t(lang, 'signIn')}</span>
                </button>
              </form>
            )}

            {mode === 'LOGIN' && twoFaTempToken && (
              <form onSubmit={handleVerify2FA} className="space-y-4">
                <div className="flex items-center gap-2 text-blue-700 dark:text-sky-400">
                  <ShieldCheck className="w-5 h-5" />
                  <h2 className="text-lg font-bold">{t(lang, 'twoFaTitle')}</h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {t(lang, 'twoFaPrompt')} <span className="font-mono font-semibold">{twoFaPhone}</span>.
                </p>
                {simulatedOtpHint && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                    {t(lang, 'twoFaCodeLabel')} <span className="font-mono font-bold">{simulatedOtpHint}</span>
                  </div>
                )}
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={twoFaCode}
                  onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={t(lang, 'otp6Placeholder')}
                  className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-center text-lg font-mono tracking-widest"
                />
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setTwoFaTempToken(null);
                      setTwoFaCode('');
                      setError(null);
                    }}
                    className="text-slate-500 hover:underline"
                  >
                    {t(lang, 'back')}
                  </button>
                  <button
                    type="button"
                    disabled={resendCooldown > 0}
                    onClick={() => handleResendOtp(twoFaPhone, '2FA')}
                    className="font-semibold text-blue-700 dark:text-sky-400 disabled:opacity-50"
                  >
                    {resendCooldown > 0
                      ? t(lang, 'resendIn', { sec: resendCooldown })
                      : t(lang, 'resendCode')}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{loading ? t(lang, 'validating') : t(lang, 'validateSession')}</span>
                </button>
              </form>
            )}

            {mode === 'REGISTER' && !otpPendingTarget && (
              <form onSubmit={handleRegister} className="space-y-3">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {t(lang, 'registerTitle')}
                </h2>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder={t(lang, 'firstNamePlaceholder')}
                    className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                  />
                  <input
                    type="text"
                    value={middleName}
                    onChange={(e) => setMiddleName(e.target.value)}
                    placeholder={t(lang, 'middleNamePlaceholder')}
                    className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder={t(lang, 'lastNamePlaceholder')}
                    className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                  />
                  <select
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                  >
                    <option value="Goma, RDC">Goma, RDC</option>
                    <option value="Kinshasa, RDC">Kinshasa, RDC</option>
                    <option value="Bukavu, RDC">Bukavu, RDC</option>
                    <option value="Lubumbashi, RDC">Lubumbashi, RDC</option>
                    <option value="Gisenyi, Rwanda">Gisenyi, Rwanda</option>
                    <option value="Kigali, Rwanda">Kigali, Rwanda</option>
                    <option value="Douala, Cameroun">Douala, Cameroun</option>
                    <option value="Abidjan, Côte d'Ivoire">Abidjan, Côte d’Ivoire</option>
                  </select>
                </div>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={t(lang, 'phonePlaceholder')}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
                />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t(lang, 'emailPlaceholder')}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="password"
                    required
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder={t(lang, 'password')}
                    className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                  />
                  <input
                    type="password"
                    required
                    maxLength={4}
                    pattern="\d{4}"
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder={t(lang, 'pinPlaceholder4')}
                    className="h-10 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
                  />
                </div>
                <label className="h-10 px-3 rounded-lg border border-dashed border-blue-300 dark:border-blue-700 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <span className="truncate">
                    {regAvatarName
                      ? t(lang, 'photoLabel', { name: regAvatarName })
                      : t(lang, 'photoOptional')}
                  </span>
                  <span className="font-semibold text-blue-700 dark:text-sky-400 shrink-0">
                    {t(lang, 'browse')}
                  </span>
                  <input type="file" accept="image/*" onChange={handleAvatarFile} className="hidden" />
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{loading ? t(lang, 'creating') : t(lang, 'register')}</span>
                </button>
              </form>
            )}

            {mode === 'REGISTER' && otpPendingTarget && (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="flex items-center gap-2 text-blue-700 dark:text-sky-400">
                  <Phone className="w-5 h-5" />
                  <h2 className="text-lg font-bold">{t(lang, 'otpVerifyTitle')}</h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {t(lang, 'otpVerifyPrompt', { target: otpPendingTarget })}
                </p>
                {simulatedOtpHint && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                    {t(lang, 'testSmsCode')} <span className="font-mono font-bold">{simulatedOtpHint}</span>
                  </div>
                )}
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={t(lang, 'otp6Placeholder')}
                  className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-center text-lg font-mono tracking-widest"
                />
                <div className="flex justify-end text-xs">
                  <button
                    type="button"
                    disabled={resendCooldown > 0}
                    onClick={() => handleResendOtp(otpPendingTarget, 'VERIFY')}
                    className="font-semibold text-blue-700 dark:text-sky-400 disabled:opacity-50"
                  >
                    {resendCooldown > 0
                      ? t(lang, 'resendIn', { sec: resendCooldown })
                      : t(lang, 'resendOtp')}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t(lang, 'validatePhone')}</span>
                </button>
              </form>
            )}

            {mode === 'RESET_PIN' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-blue-700 dark:text-sky-400" />
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {t(lang, 'resetPinTitle')}
                  </h2>
                </div>
                {resetStep === 'REQUEST' ? (
                  <form onSubmit={handleSendResetOtp} className="space-y-3">
                    <input
                      type="text"
                      required
                      value={resetId}
                      onChange={(e) => setResetId(e.target.value)}
                      placeholder={t(lang, 'resetPinIdPlaceholder')}
                      className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-11 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold"
                    >
                      {t(lang, 'sendOtpCode')}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleConfirmResetPin} className="space-y-3">
                    {simulatedOtpHint && (
                      <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                        {t(lang, 'otpReceived')} <span className="font-mono font-bold">{simulatedOtpHint}</span>
                      </div>
                    )}
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={resetOtp}
                      onChange={(e) => setResetOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder={t(lang, 'otp6Placeholder')}
                      className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
                    />
                    <input
                      type="password"
                      required
                      maxLength={4}
                      value={resetNewPin}
                      onChange={(e) => setResetNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder={t(lang, 'newPinPlaceholder')}
                      className="w-full h-11 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm font-mono"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-11 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold"
                    >
                      {t(lang, 'saveNewPin')}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Security assurances & Admin WhatsApp Contact */}
          <div className="mt-6 pt-4 border-t border-blue-200/70 dark:border-blue-800/60 space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-sky-400" />
                <span>{t(lang, 'securityBadgeLeft')}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <Fingerprint className="w-4 h-4 text-slate-400" />
                <span>{t(lang, 'securityBadgeRight')}</span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="font-mono text-[11px] truncate">
                {t(lang, 'adminShort')} : {overview?.adminContact?.adminPhone || '+243815988527'}
              </span>
              <a
                href={`https://wa.me/${(overview?.adminContact?.whatsappNumber || '+243815988527').replace(/\D/g, '')}?text=${encodeURIComponent(
                  overview?.adminContact?.whatsappConditionsText || t(lang, 'waDefaultGreeting')
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-sky-400 hover:underline shrink-0"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{t(lang, 'waAdminLabel')}</span>
              </a>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
