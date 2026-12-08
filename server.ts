import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type {
  ApiProviderLog,
  AppNotification,
  ChatMessage,
  CurrencyCode,
  ExchangeRate,
  GroupMember,
  GroupOrderType,
  GroupStatus,
  OrderChangeVote,
  PaymentMethod,
  PaymentProviderConfig,
  PaymentTransaction,
  RoundStatus,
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
} from './src/types';
import {
  OPERATOR_CATALOG,
  executeOperatorCollection,
  executeOperatorDisbursement,
  executeOperatorVerify,
  getMissingEnvVars,
  testOperatorConnection,
  verifyOperatorWebhookSignature,
} from './server/operators';

dotenv.config();

const PORT = 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface InternalUser extends User {
  passwordHash: string;
  pinHash: string;
  failedAttempts: number;
  lockedUntil?: number;
}

interface OtpRecord {
  code: string;
  target: string;
  expiresAt: number;
  purpose: 'VERIFY' | '2FA' | 'RESET_PIN';
  userId?: string;
}

interface RefreshRecord {
  token: string;
  userId: string;
  sessionId: string;
  impersonatedBy?: string;
  expiresAt: number;
}

interface AuthedRequest extends Request {
  user?: InternalUser;
  sessionId?: string;
  impersonatedBy?: string;
  rawBody?: string;
}

// ============================================================================
// SECURITY HELPERS (scrypt + timingSafeEqual + HMAC-SHA256 JWT)
// ============================================================================

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(secret: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derivedBuf = crypto.scryptSync(secret, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derivedBuf.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, keyBuf);
}

function signToken(payload: Record<string, unknown>, ttlMs: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + ttlMs })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken<T extends Record<string, unknown>>(token: string): T | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(`${header}.${body}`)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & {
      exp?: number;
    };
    if (!decoded.exp || Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function sanitizeUser(u: InternalUser): User {
  const { passwordHash: _p, pinHash: _pin, failedAttempts: _f, lockedUntil: _l, ...safe } = u;
  return safe;
}

function isValidE164(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone.trim());
}

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

// ============================================================================
// SERVER DATA STORE (BackendIntegre PostgreSQL + Laravel Reverb Architecture)
// ============================================================================

const users: InternalUser[] = [];
const sessions: UserSession[] = [];
const refreshTokens: RefreshRecord[] = [];
const otpStore: OtpRecord[] = [];
const exchangeRates: ExchangeRate[] = [];
const groups: TontineGroup[] = [];
const groupMembers: GroupMember[] = [];
const rounds: TontineRound[] = [];
const transactions: PaymentTransaction[] = [];
const providerConfigs: PaymentProviderConfig[] = [];
const providerLogs: ApiProviderLog[] = [];
const chatMessages: ChatMessage[] = [];
const notifications: AppNotification[] = [];
const securityLogs: SecurityLog[] = [];
const orderVotes: OrderChangeVote[] = [];
const blockedDmPairs = new Set<string>();
const saasSubscriptions: SaasSubscription[] = [];

const SAAS_PLANS: SaasPlan[] = [
  {
    id: 'STARTER',
    name: 'Starter Communauté',
    tagline: 'Idéal pour démarrer une petite tontine familiale',
    monthlyPriceUsd: 0,
    maxMembersPerGroup: 10,
    maxActiveGroups: 2,
    features: [
      'Jusqu’à 10 membres par groupe',
      'Cotisations Mobile Money & Cash manuel',
      'Chat groupe temps réel & rappels automatiques',
    ],
  },
  {
    id: 'PRO',
    name: 'Tontine+ Pro SaaS',
    tagline: 'Pour associations commerciales, marchés et motards',
    monthlyPriceUsd: 9,
    maxMembersPerGroup: 50,
    maxActiveGroups: 15,
    features: [
      'Jusqu’à 50 membres par groupe',
      'Reçus & relevés PDF certifiés + QR Code',
      'Enchères, tirages aléatoires & votes sécurisés',
      'Support WhatsApp (WA) Admin prioritaire',
    ],
  },
  {
    id: 'ENTERPRISE',
    name: 'Fédération / ONG',
    tagline: 'Gestion multi-groupes à grande échelle & API directes',
    monthlyPriceUsd: 29,
    maxMembersPerGroup: 500,
    maxActiveGroups: 999,
    features: [
      'Jusqu’à 500 membres par groupe',
      'Multi-devises temps réel (USD, CDF, RWF, FCFA, XAF)',
      'Double signature Trésorier/Président & audit complet',
      'Routage direct 9 opérateurs & webhooks HMAC',
    ],
  },
];

function getPlanById(planId?: SaasPlanId): SaasPlan {
  return SAAS_PLANS.find((p) => p.id === planId) || SAAS_PLANS[0];
}

function computeSaasRevenueSummary(): SaasRevenueSummary {
  const activeSubs = saasSubscriptions.filter((s) => s.status === 'ACTIVE');
  const mrrUsd = Number(activeSubs.reduce((sum, s) => sum + s.monthlyFeeUsd, 0).toFixed(2));
  const transactionFeeVolumeUsd = Number(
    transactions
      .filter((t) => t.status === 'PAID')
      .reduce((sum, t) => {
        const rate = exchangeRates.find((r) => r.currency === t.currency)?.rateToUsd || 1;
        return sum + t.feeAmount / rate;
      }, 0)
      .toFixed(2)
  );
  return {
    mrrUsd,
    arrUsd: Number((mrrUsd * 12).toFixed(2)),
    activeSubscriptionsCount: activeSubs.length,
    trialCount: saasSubscriptions.filter((s) => s.status === 'TRIAL').length,
    pastDueCount: saasSubscriptions.filter((s) => s.status === 'PAST_DUE').length,
    suspendedCount: saasSubscriptions.filter((s) => s.status === 'SUSPENDED').length,
    transactionFeeVolumeUsd,
    totalPlatformRevenueUsd: Number((mrrUsd + transactionFeeVolumeUsd).toFixed(2)),
  };
}

interface AdminContactSettings {
  adminName: string;
  adminPhone: string;
  whatsappNumber: string;
  whatsappConditionsText: string;
  receivePaymentAlerts: boolean;
  updatedAt: string;
  updatedBy: string;
}

const adminContact: AdminContactSettings = {
  adminName: 'Thierry Mlisho Sambya',
  adminPhone: '+243815988527',
  whatsappNumber: '+243815988527',
  whatsappConditionsText:
    'Conditions Tontine+ : Cotisation à l’échéance, pénalité selon le règlement du groupe. Envoyez votre reçu ou demande d’adhésion ici.',
  receivePaymentAlerts: true,
  updatedAt: new Date().toISOString(),
  updatedBy: 'Thierry Mlisho Sambya',
};

function addSecurityLog(
  action: string,
  severity: 'INFO' | 'WARNING' | 'CRITICAL',
  details: string,
  req?: Request,
  user?: InternalUser
) {
  securityLogs.unshift({
    id: uid('sec'),
    userId: user?.id,
    userEmail: user?.email,
    action,
    severity,
    ipAddress: (req?.ip || '127.0.0.1').replace('::ffff:', ''),
    deviceFingerprint: (req?.headers['x-device-fingerprint'] as string) || 'web-browser-fp',
    details,
    createdAt: new Date().toISOString(),
  });
  if (securityLogs.length > 250) securityLogs.length = 250;
}

function addNotification(
  userId: string,
  title: string,
  body: string,
  channel: 'PUSH' | 'SMS' | 'WEBSOCKET',
  category: 'PAYMENT' | 'ROUND' | 'CHAT' | 'SECURITY' | 'ALERT'
) {
  const notif: AppNotification = {
    id: uid('notif'),
    userId,
    title,
    body,
    channel,
    category,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  notifications.unshift(notif);
  broadcastToRoom(`user_${userId}`, { type: 'notification:new', payload: notif });
  return notif;
}

// ============================================================================
// WEBSOCKET HUB (Laravel Reverb Room Simulation: group_{id}, dm_{u1}_{u2})
// ============================================================================

interface WsClient {
  ws: WebSocket;
  userId: string;
  fullName: string;
  rooms: Set<string>;
}

const wsClients = new Set<WsClient>();

function broadcastToRoom(roomId: string, event: { type: string; payload: unknown }) {
  const encoded = JSON.stringify({ roomId, ...event });
  for (const client of wsClients) {
    if (client.rooms.has(roomId) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(encoded);
    }
  }
}

function getOnlineUserIds(): string[] {
  return Array.from(new Set(Array.from(wsClients).map((c) => c.userId)));
}

function broadcastPresence() {
  const onlineIds = getOnlineUserIds();
  const payload = JSON.stringify({ type: 'presence:update', payload: { onlineUserIds: onlineIds } });
  for (const client of wsClients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

function getDmRoomId(u1: string, u2: string): string {
  return u1 < u2 ? `dm_${u1}_${u2}` : `dm_${u2}_${u1}`;
}

// ============================================================================
// SEED DEMO & MANDATORY SUPER ADMIN ACCOUNT
// ============================================================================

function seedDatabase() {
  const now = new Date();
  const isoDaysAgo = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();
  const isoDaysAhead = (d: number) => new Date(now.getTime() + d * 86400000).toISOString().slice(0, 10);

  // 1. Exchange Rates
  exchangeRates.push(
    { currency: 'USD', rateToUsd: 1, symbol: '$', updatedAt: isoDaysAgo(1), updatedBy: 'Thierry Mlisho Sambya' },
    { currency: 'CDF', rateToUsd: 2850, symbol: 'FC', updatedAt: isoDaysAgo(0), updatedBy: 'Thierry Mlisho Sambya' },
    { currency: 'RWF', rateToUsd: 1380, symbol: 'FRw', updatedAt: isoDaysAgo(0), updatedBy: 'Thierry Mlisho Sambya' },
    { currency: 'FCFA', rateToUsd: 615, symbol: 'FCFA', updatedAt: isoDaysAgo(2), updatedBy: 'Thierry Mlisho Sambya' },
    { currency: 'XAF', rateToUsd: 615, symbol: 'XAF', updatedAt: isoDaysAgo(2), updatedBy: 'Thierry Mlisho Sambya' }
  );

  // 2. Users (Including Mandatory Super Admin Thierry Mlisho Sambya)
  const thierryPassword = process.env.SUPER_ADMIN_PASSWORD || 'Thierry 2712@';
  const thierryPin = process.env.SUPER_ADMIN_PIN || '2712';
  const demoPasswordHash = hashSecret('Tontine2026@');

  const uThierry: InternalUser = {
    id: 'usr_thierry_admin',
    firstName: 'Thierry',
    lastName: 'Mlisho Sambya',
    fullName: 'Thierry Mlisho Sambya',
    email: 'mlishomsambyathierry@gmail.com',
    phone: '+243815988527',
    role: 'SUPER_ADMIN',
    avatarUrl: '/src/assets/images/avatar_thierry_admin_1796584888901.jpg',
    isVerified: true,
    twoFactorEnabled: true,
    biometricEnabled: true,
    trustScore: 100,
    zone: 'Goma, RDC',
    createdAt: isoDaysAgo(90),
    passwordHash: hashSecret(thierryPassword),
    pinHash: hashSecret(thierryPin),
    failedAttempts: 0,
  };

  const uMarie: InternalUser = {
    id: 'usr_marie_pres',
    firstName: 'Marie',
    lastName: 'Kavira',
    middleName: 'Nzanzu',
    fullName: 'Mama Marie Kavira',
    email: 'marie.kavira@tontineplus.cd',
    phone: '+243992165640',
    role: 'PRESIDENT',
    avatarUrl: '/src/assets/images/avatar_mama_marie_1796584889304.jpg',
    isVerified: true,
    twoFactorEnabled: true,
    biometricEnabled: true,
    trustScore: 98,
    zone: 'Goma, RDC',
    createdAt: isoDaysAgo(75),
    passwordHash: demoPasswordHash,
    pinHash: hashSecret('1234'),
    failedAttempts: 0,
  };

  const uJean: InternalUser = {
    id: 'usr_jean_tres',
    firstName: 'Jean-Claude',
    lastName: 'Habimana',
    fullName: 'Jean-Claude Habimana',
    email: 'jean.habimana@tontineplus.rw',
    phone: '+250788412390',
    role: 'TREASURER',
    avatarUrl: '/src/assets/images/avatar_jean_treasurer_1796584889469.jpg',
    isVerified: true,
    twoFactorEnabled: true,
    biometricEnabled: true,
    trustScore: 97,
    zone: 'Gisenyi, Rwanda',
    createdAt: isoDaysAgo(70),
    passwordHash: demoPasswordHash,
    pinHash: hashSecret('4321'),
    failedAttempts: 0,
  };

  const uEsperance: InternalUser = {
    id: 'usr_esperance',
    firstName: 'Espérance',
    lastName: 'Mukamana',
    fullName: 'Espérance Mukamana',
    email: 'esperance@tontineplus.cd',
    phone: '+243971104455',
    role: 'MEMBER',
    isVerified: true,
    twoFactorEnabled: false,
    biometricEnabled: true,
    trustScore: 95,
    zone: 'Goma, RDC',
    createdAt: isoDaysAgo(60),
    passwordHash: demoPasswordHash,
    pinHash: hashSecret('1111'),
    failedAttempts: 0,
  };

  const uPatrick: InternalUser = {
    id: 'usr_patrick',
    firstName: 'Patrick',
    lastName: 'Kabongo',
    fullName: 'Patrick Kabongo',
    email: 'patrick@tontineplus.cd',
    phone: '+243823456789',
    role: 'MEMBER',
    isVerified: true,
    twoFactorEnabled: false,
    biometricEnabled: false,
    trustScore: 81,
    zone: 'Kinshasa, RDC',
    createdAt: isoDaysAgo(55),
    passwordHash: demoPasswordHash,
    pinHash: hashSecret('2222'),
    failedAttempts: 0,
  };

  const uGrace: InternalUser = {
    id: 'usr_grace',
    firstName: 'Grace',
    lastName: 'Mutombo',
    fullName: 'Grace Mutombo',
    email: 'grace@tontineplus.cd',
    phone: '+243891234567',
    role: 'MEMBER',
    isVerified: true,
    twoFactorEnabled: false,
    biometricEnabled: true,
    trustScore: 93,
    zone: 'Bukavu, RDC',
    createdAt: isoDaysAgo(48),
    passwordHash: demoPasswordHash,
    pinHash: hashSecret('3333'),
    failedAttempts: 0,
  };

  const uAline: InternalUser = {
    id: 'usr_aline',
    firstName: 'Aline',
    lastName: 'Uwimana',
    fullName: 'Aline Uwimana',
    email: 'aline@tontineplus.rw',
    phone: '+250783456789',
    role: 'MEMBER',
    isVerified: true,
    twoFactorEnabled: false,
    biometricEnabled: true,
    trustScore: 96,
    zone: 'Kigali, Rwanda',
    createdAt: isoDaysAgo(40),
    passwordHash: demoPasswordHash,
    pinHash: hashSecret('4444'),
    failedAttempts: 0,
  };

  const uGuest: InternalUser = {
    id: 'usr_guest',
    firstName: 'Visiteur',
    lastName: 'Observateur',
    fullName: 'Visiteur Observateur',
    email: 'guest@tontineplus.org',
    phone: '+243800000000',
    role: 'GUEST',
    isVerified: true,
    twoFactorEnabled: false,
    biometricEnabled: false,
    trustScore: 100,
    zone: 'Goma, RDC',
    createdAt: isoDaysAgo(10),
    passwordHash: hashSecret('Guest2026@'),
    pinHash: hashSecret('0000'),
    failedAttempts: 0,
  };

  users.push(uThierry, uMarie, uJean, uEsperance, uPatrick, uGrace, uAline, uGuest);

  // 3. Payment Providers (7 Direct Operator APIs + Aggregators + Manual)
  providerConfigs.push(
    {
      id: 'AIRTEL_DIRECT',
      label: 'Airtel Money RDC Direct API (v2)',
      category: 'DIRECT_OPERATOR',
      countries: ['RDC (+243)', 'Rwanda (+250)', 'Congo (+242)'],
      feePercent: 1.2,
      enabled: true,
      environment: process.env.AIRTEL_BASE_URL_LIVE && process.env.AIRTEL_CLIENT_ID ? 'live' : 'sandbox',
      endpointSummary: 'POST /merchant/v2/payments/ (openapiuat.airtel.cd)',
      hasCredentials: Boolean(
        process.env.AIRTEL_BEARER_TOKEN ||
          (process.env.AIRTEL_CLIENT_ID && process.env.AIRTEL_CLIENT_SECRET)
      ),
      priority: 1,
    },
    {
      id: 'MTN_DIRECT',
      label: 'MTN MoMo Direct API',
      category: 'DIRECT_OPERATOR',
      countries: ['Rwanda (+250)', 'Cameroun (+237)', 'Côte d’Ivoire (+225)'],
      feePercent: 1.3,
      enabled: true,
      environment: process.env.MTN_SUBSCRIPTION_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /collection/v1_0/requesttopay & /disbursement/v1_0/transfer',
      hasCredentials: Boolean(process.env.MTN_SUBSCRIPTION_KEY),
      priority: 2,
    },
    {
      id: 'ORANGE_DIRECT',
      label: 'Orange Money Direct API',
      category: 'DIRECT_OPERATOR',
      countries: ['RDC (+243)', 'Cameroun (+237)', 'Côte d’Ivoire (+225)'],
      feePercent: 1.5,
      enabled: true,
      environment: process.env.ORANGE_CLIENT_ID ? 'live' : 'sandbox',
      endpointSummary: 'POST /orange-money-webpay/dev/v1/webpayment',
      hasCredentials: Boolean(process.env.ORANGE_CLIENT_ID),
      priority: 3,
    },
    {
      id: 'MPESA_DIRECT',
      label: 'M-Pesa Vodacom / Daraja API',
      category: 'DIRECT_OPERATOR',
      countries: ['RDC (+243)', 'Kenya (+254)', 'Rwanda (+250)'],
      feePercent: 1.4,
      enabled: true,
      environment: process.env.MPESA_CONSUMER_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /mpesa/stkpush/v1/processrequest & B2C',
      hasCredentials: Boolean(process.env.MPESA_CONSUMER_KEY),
      priority: 4,
    },
    {
      id: 'WAVE_DIRECT',
      label: 'Wave Checkout Direct API',
      category: 'DIRECT_OPERATOR',
      countries: ['Côte d’Ivoire (+225)', 'Sénégal (+221)'],
      feePercent: 1.0,
      enabled: true,
      environment: process.env.WAVE_API_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /v1/checkout/sessions',
      hasCredentials: Boolean(process.env.WAVE_API_KEY),
      priority: 5,
    },
    {
      id: 'MOOV_DIRECT',
      label: 'Moov Africa Direct API',
      category: 'DIRECT_OPERATOR',
      countries: ['Côte d’Ivoire (+225)', 'Bénin (+229)'],
      feePercent: 1.5,
      enabled: true,
      environment: process.env.MOOV_API_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /moov/v1/collection & /disbursement',
      hasCredentials: Boolean(process.env.MOOV_API_KEY),
      priority: 6,
    },
    {
      id: 'MAISHAPAY',
      label: 'MaishaPay Local Gateway',
      category: 'DIRECT_OPERATOR',
      countries: ['RDC (+243)', 'Rwanda (+250)'],
      feePercent: 1.6,
      enabled: true,
      environment: process.env.MAISHAPAY_API_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /api/v1/payments/initiate (HMAC X-Maisha-Signature)',
      hasCredentials: Boolean(process.env.MAISHAPAY_API_KEY),
      priority: 7,
    },
    {
      id: 'CINETPAY',
      label: 'CinetPay Agrégateur',
      category: 'AGGREGATOR',
      countries: ['RDC', 'Côte d’Ivoire', 'Cameroun', 'Sénégal'],
      feePercent: 2.2,
      enabled: true,
      environment: process.env.CINETPAY_API_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /v2/payment (Multi-opérateurs Afrique)',
      hasCredentials: Boolean(process.env.CINETPAY_API_KEY),
      priority: 8,
    },
    {
      id: 'FLUTTERWAVE',
      label: 'Flutterwave Standard',
      category: 'AGGREGATOR',
      countries: ['Rwanda', 'RDC', 'Carte Visa/Mastercard'],
      feePercent: 2.5,
      enabled: true,
      environment: process.env.FLUTTERWAVE_SECRET_KEY ? 'live' : 'sandbox',
      endpointSummary: 'POST /v3/charges & /v3/transfers',
      hasCredentials: Boolean(process.env.FLUTTERWAVE_SECRET_KEY),
      priority: 9,
    },
    {
      id: 'MOBILE_MANUAL',
      label: 'Mobile Money Manuel (Réf. SMS)',
      category: 'MANUAL',
      countries: ['Toutes zones'],
      feePercent: 0,
      enabled: true,
      environment: 'live',
      endpointSummary: 'Validation Trésorier avec ID transaction',
      hasCredentials: true,
      priority: 10,
    },
    {
      id: 'CASH',
      label: 'Espèces / Cash en Caisse',
      category: 'MANUAL',
      countries: ['Toutes zones'],
      feePercent: 0,
      enabled: true,
      environment: 'live',
      endpointSummary: 'Enregistrement Trésorier + Photo Reçu + PIN',
      hasCredentials: true,
      priority: 11,
    }
  );

  // 4. Seed Groups
  const gGoma: TontineGroup = {
    id: 'grp_goma_mamans',
    name: 'Likelemba des Mamans de Goma',
    description: 'Caisse solidaire des femmes commerçantes du Marché Virunga et Kituku à Goma. Cotisation mensuelle sécurisée avec tirage transparent.',
    zone: 'Goma, RDC',
    currency: 'USD',
    contributionAmount: 100,
    frequency: 'MONTHLY',
    startDate: isoDaysAgo(45).slice(0, 10),
    maxMembers: 10,
    orderType: 'FIXED',
    orderLocked: true,
    penaltyPercent: 5,
    penaltyGraceDays: 2,
    treasurerWithdrawalLimitUsd: 500,
    rulesText: '1. Cotisation due avant le 15 de chaque mois.\n2. Retard > 2 jours entraîne +5% de pénalité automatique.\n3. Un membre ayant déjà reçu sa main ne peut quitter le groupe avant la fin du cycle.',
    inviteCode: 'LIK-2026-GOMA',
    status: 'ACTIVE',
    chatClosed: false,
    presidentId: uMarie.id,
    treasurerId: uJean.id,
    currentCycleNumber: 1,
    planId: 'PRO',
    subscriptionStatus: 'ACTIVE',
    createdAt: isoDaysAgo(60),
  };

  const gImani: TontineGroup = {
    id: 'grp_imani_gisenyi',
    name: 'Tontine Imani Gisenyi',
    description: 'Groupe transfrontalier Gisenyi–Goma pour entrepreneurs et boutiquiers. Cotisations bi-mensuelles via MTN MoMo et Airtel.',
    zone: 'Gisenyi, Rwanda',
    currency: 'RWF',
    contributionAmount: 50000,
    frequency: 'BIWEEKLY',
    startDate: isoDaysAgo(20).slice(0, 10),
    maxMembers: 8,
    orderType: 'RANDOM',
    orderLocked: false,
    penaltyPercent: 5,
    penaltyGraceDays: 2,
    treasurerWithdrawalLimitUsd: 500,
    rulesText: 'Cotisations en RWF via MTN MoMo Direct ou Airtel Money. Tirage au sort transparent à chaque début de cycle.',
    inviteCode: 'IMANI-2026-RW',
    status: 'ACTIVE',
    chatClosed: false,
    presidentId: uMarie.id,
    treasurerId: uJean.id,
    currentCycleNumber: 1,
    planId: 'PRO',
    subscriptionStatus: 'ACTIVE',
    createdAt: isoDaysAgo(30),
  };

  const gMotards: TontineGroup = {
    id: 'grp_motards_kin',
    name: 'Solidarité Motards Kinshasa',
    description: 'Likelemba hebdomadaire des conducteurs de Limete et Matonge pour achat de pièces et renouvellement de motos.',
    zone: 'Kinshasa, RDC',
    currency: 'USD',
    contributionAmount: 50,
    frequency: 'WEEKLY',
    startDate: isoDaysAgo(14).slice(0, 10),
    maxMembers: 12,
    orderType: 'AUCTION',
    orderLocked: false,
    penaltyPercent: 5,
    penaltyGraceDays: 2,
    treasurerWithdrawalLimitUsd: 400,
    rulesText: 'Mode Enchère : le membre qui offre le meilleur bonus passe en priorité au tour suivant. Bonus réparti dans la caisse commune.',
    inviteCode: 'MOTO-2026-KIN',
    status: 'ACTIVE',
    chatClosed: false,
    presidentId: uThierry.id,
    treasurerId: uJean.id,
    currentCycleNumber: 1,
    planId: 'ENTERPRISE',
    subscriptionStatus: 'ACTIVE',
    createdAt: isoDaysAgo(21),
  };

  groups.push(gGoma, gImani, gMotards);

  saasSubscriptions.push(
    {
      id: 'sub_goma',
      groupId: gGoma.id,
      groupName: gGoma.name,
      ownerUserId: uMarie.id,
      ownerName: uMarie.fullName,
      planId: 'PRO',
      status: 'ACTIVE',
      monthlyFeeUsd: 9,
      startedAt: isoDaysAgo(60),
      renewsAt: isoDaysAhead(25),
      lastPaymentMethod: 'AIRTEL_DIRECT',
      lastTxId: 'SAAS-PRO-2026-01',
    },
    {
      id: 'sub_imani',
      groupId: gImani.id,
      groupName: gImani.name,
      ownerUserId: uMarie.id,
      ownerName: uMarie.fullName,
      planId: 'PRO',
      status: 'ACTIVE',
      monthlyFeeUsd: 9,
      startedAt: isoDaysAgo(30),
      renewsAt: isoDaysAhead(18),
      lastPaymentMethod: 'MTN_DIRECT',
      lastTxId: 'SAAS-PRO-2026-02',
    },
    {
      id: 'sub_motards',
      groupId: gMotards.id,
      groupName: gMotards.name,
      ownerUserId: uThierry.id,
      ownerName: uThierry.fullName,
      planId: 'ENTERPRISE',
      status: 'ACTIVE',
      monthlyFeeUsd: 29,
      startedAt: isoDaysAgo(21),
      renewsAt: isoDaysAhead(9),
      lastPaymentMethod: 'MPESA_DIRECT',
      lastTxId: 'SAAS-ENT-2026-03',
    }
  );

  // 5. Group Members
  const gmList: GroupMember[] = [
    // Goma Mamans (5 approved + 1 pending)
    {
      id: 'gm_1', groupId: gGoma.id, userId: uMarie.id, fullName: uMarie.fullName, phone: uMarie.phone,
      avatarUrl: uMarie.avatarUrl, groupRole: 'PRESIDENT', status: 'APPROVED', queuePosition: 1,
      auctionBidAmount: 0, trustScore: 98, totalContributedUsd: 300, totalReceivedUsd: 500, hasReceivedMain: true,
      chatBanned: false, joinedAt: isoDaysAgo(60),
    },
    {
      id: 'gm_2', groupId: gGoma.id, userId: uJean.id, fullName: uJean.fullName, phone: uJean.phone,
      avatarUrl: uJean.avatarUrl, groupRole: 'TREASURER', status: 'APPROVED', queuePosition: 2,
      auctionBidAmount: 0, trustScore: 97, totalContributedUsd: 300, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(59),
    },
    {
      id: 'gm_3', groupId: gGoma.id, userId: uEsperance.id, fullName: uEsperance.fullName, phone: uEsperance.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 3,
      auctionBidAmount: 0, trustScore: 95, totalContributedUsd: 250, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(58),
    },
    {
      id: 'gm_4', groupId: gGoma.id, userId: uGrace.id, fullName: uGrace.fullName, phone: uGrace.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 4,
      auctionBidAmount: 0, trustScore: 93, totalContributedUsd: 300, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(56),
    },
    {
      id: 'gm_5', groupId: gGoma.id, userId: uPatrick.id, fullName: uPatrick.fullName, phone: uPatrick.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 5,
      auctionBidAmount: 0, trustScore: 81, totalContributedUsd: 200, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(54),
    },
    {
      id: 'gm_6', groupId: gGoma.id, userId: uAline.id, fullName: uAline.fullName, phone: uAline.phone,
      groupRole: 'MEMBER', status: 'PENDING', queuePosition: 6,
      auctionBidAmount: 0, trustScore: 96, totalContributedUsd: 0, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(1),
    },
    // Imani Gisenyi (4 approved)
    {
      id: 'gm_7', groupId: gImani.id, userId: uJean.id, fullName: uJean.fullName, phone: uJean.phone,
      avatarUrl: uJean.avatarUrl, groupRole: 'TREASURER', status: 'APPROVED', queuePosition: 1,
      auctionBidAmount: 0, trustScore: 97, totalContributedUsd: 72, totalReceivedUsd: 145, hasReceivedMain: true,
      chatBanned: false, joinedAt: isoDaysAgo(30),
    },
    {
      id: 'gm_8', groupId: gImani.id, userId: uAline.id, fullName: uAline.fullName, phone: uAline.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 2,
      auctionBidAmount: 0, trustScore: 96, totalContributedUsd: 72, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(29),
    },
    {
      id: 'gm_9', groupId: gImani.id, userId: uMarie.id, fullName: uMarie.fullName, phone: uMarie.phone,
      avatarUrl: uMarie.avatarUrl, groupRole: 'PRESIDENT', status: 'APPROVED', queuePosition: 3,
      auctionBidAmount: 0, trustScore: 98, totalContributedUsd: 72, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(28),
    },
    {
      id: 'gm_10', groupId: gImani.id, userId: uEsperance.id, fullName: uEsperance.fullName, phone: uEsperance.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 4,
      auctionBidAmount: 0, trustScore: 95, totalContributedUsd: 36, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(27),
    },
    // Motards Kinshasa (4 approved)
    {
      id: 'gm_11', groupId: gMotards.id, userId: uThierry.id, fullName: uThierry.fullName, phone: uThierry.phone,
      avatarUrl: uThierry.avatarUrl, groupRole: 'PRESIDENT', status: 'APPROVED', queuePosition: 1,
      auctionBidAmount: 15, trustScore: 100, totalContributedUsd: 100, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(21),
    },
    {
      id: 'gm_12', groupId: gMotards.id, userId: uPatrick.id, fullName: uPatrick.fullName, phone: uPatrick.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 2,
      auctionBidAmount: 10, trustScore: 81, totalContributedUsd: 100, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(20),
    },
    {
      id: 'gm_13', groupId: gMotards.id, userId: uJean.id, fullName: uJean.fullName, phone: uJean.phone,
      avatarUrl: uJean.avatarUrl, groupRole: 'TREASURER', status: 'APPROVED', queuePosition: 3,
      auctionBidAmount: 5, trustScore: 97, totalContributedUsd: 100, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(19),
    },
    {
      id: 'gm_14', groupId: gMotards.id, userId: uGrace.id, fullName: uGrace.fullName, phone: uGrace.phone,
      groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 4,
      auctionBidAmount: 0, trustScore: 93, totalContributedUsd: 50, totalReceivedUsd: 0, hasReceivedMain: false,
      chatBanned: false, joinedAt: isoDaysAgo(18),
    },
  ];
  groupMembers.push(...gmList);

  // 6. Rounds
  rounds.push(
    // Goma Rounds (500 USD expected per round = 5 members * 100)
    {
      id: 'rnd_goma_1', groupId: gGoma.id, cycleNumber: 1, roundNumber: 1,
      beneficiaryUserId: uMarie.id, beneficiaryName: uMarie.fullName, beneficiaryPhone: uMarie.phone, beneficiaryAvatar: uMarie.avatarUrl,
      dueDate: isoDaysAgo(35).slice(0, 10), expectedAmount: 500, collectedAmount: 500, currency: 'USD',
      status: 'DISTRIBUTED', payoutStatus: 'SUCCESS', payoutMethod: 'AIRTEL_DIRECT', payoutTxId: 'AIR-OUT-904821',
      payoutDate: isoDaysAgo(34), postponeVotes: [],
    },
    {
      id: 'rnd_goma_2', groupId: gGoma.id, cycleNumber: 1, roundNumber: 2,
      beneficiaryUserId: uJean.id, beneficiaryName: uJean.fullName, beneficiaryPhone: uJean.phone, beneficiaryAvatar: uJean.avatarUrl,
      dueDate: isoDaysAgo(5).slice(0, 10), expectedAmount: 500, collectedAmount: 500, currency: 'USD',
      status: 'COLLECTED', payoutStatus: 'PENDING', postponeVotes: [],
    },
    {
      id: 'rnd_goma_3', groupId: gGoma.id, cycleNumber: 1, roundNumber: 3,
      beneficiaryUserId: uEsperance.id, beneficiaryName: uEsperance.fullName, beneficiaryPhone: uEsperance.phone,
      dueDate: isoDaysAhead(2), expectedAmount: 500, collectedAmount: 350, currency: 'USD',
      status: 'ACTIVE', postponeVotes: [],
    },
    {
      id: 'rnd_goma_4', groupId: gGoma.id, cycleNumber: 1, roundNumber: 4,
      beneficiaryUserId: uGrace.id, beneficiaryName: uGrace.fullName, beneficiaryPhone: uGrace.phone,
      dueDate: isoDaysAhead(32), expectedAmount: 500, collectedAmount: 0, currency: 'USD',
      status: 'PENDING', postponeVotes: [],
    },
    {
      id: 'rnd_goma_5', groupId: gGoma.id, cycleNumber: 1, roundNumber: 5,
      beneficiaryUserId: uPatrick.id, beneficiaryName: uPatrick.fullName, beneficiaryPhone: uPatrick.phone,
      dueDate: isoDaysAhead(62), expectedAmount: 500, collectedAmount: 0, currency: 'USD',
      status: 'PENDING', postponeVotes: [],
    },
    // Imani Gisenyi Rounds (200,000 RWF expected = 4 * 50,000)
    {
      id: 'rnd_imani_1', groupId: gImani.id, cycleNumber: 1, roundNumber: 1,
      beneficiaryUserId: uJean.id, beneficiaryName: uJean.fullName, beneficiaryPhone: uJean.phone, beneficiaryAvatar: uJean.avatarUrl,
      dueDate: isoDaysAgo(10).slice(0, 10), expectedAmount: 200000, collectedAmount: 200000, currency: 'RWF',
      status: 'DISTRIBUTED', payoutStatus: 'SUCCESS', payoutMethod: 'MTN_DIRECT', payoutTxId: 'MTN-OUT-77102',
      payoutDate: isoDaysAgo(9), postponeVotes: [],
    },
    {
      id: 'rnd_imani_2', groupId: gImani.id, cycleNumber: 1, roundNumber: 2,
      beneficiaryUserId: uAline.id, beneficiaryName: uAline.fullName, beneficiaryPhone: uAline.phone,
      dueDate: isoDaysAhead(3), expectedAmount: 200000, collectedAmount: 150000, currency: 'RWF',
      status: 'ACTIVE', postponeVotes: [],
    },
    // Motards Kinshasa Rounds (200 USD expected = 4 * 50)
    {
      id: 'rnd_moto_1', groupId: gMotards.id, cycleNumber: 1, roundNumber: 1,
      beneficiaryUserId: uThierry.id, beneficiaryName: uThierry.fullName, beneficiaryPhone: uThierry.phone, beneficiaryAvatar: uThierry.avatarUrl,
      dueDate: isoDaysAgo(3).slice(0, 10), expectedAmount: 200, collectedAmount: 150, currency: 'USD',
      status: 'OVERDUE', postponeVotes: [],
    }
  );

  // 7. Transactions
  transactions.push(
    {
      id: 'tx_1', idempotencyKey: 'idem_seed_1', groupId: gGoma.id, groupName: gGoma.name,
      roundId: 'rnd_goma_3', roundNumber: 3, userId: uMarie.id, userName: uMarie.fullName, userPhone: uMarie.phone,
      amount: 100, penaltyAmount: 0, feeAmount: 1.2, netAmount: 100, currency: 'USD',
      method: 'AIRTEL_DIRECT', operatorName: 'Airtel Money RDC', providerTxId: 'AIR-CD-8839201',
      status: 'PAID', webhookStatus: 'VERIFIED_HMAC', createdAt: isoDaysAgo(4), updatedAt: isoDaysAgo(4),
    },
    {
      id: 'tx_2', idempotencyKey: 'idem_seed_2', groupId: gGoma.id, groupName: gGoma.name,
      roundId: 'rnd_goma_3', roundNumber: 3, userId: uJean.id, userName: uJean.fullName, userPhone: uJean.phone,
      amount: 100, penaltyAmount: 0, feeAmount: 1.3, netAmount: 100, currency: 'USD',
      method: 'MTN_DIRECT', operatorName: 'MTN MoMo Rwanda', providerTxId: 'MTN-RW-5519204',
      status: 'PAID', webhookStatus: 'SUCCESSFUL', createdAt: isoDaysAgo(3), updatedAt: isoDaysAgo(3),
    },
    {
      id: 'tx_3', idempotencyKey: 'idem_seed_3', groupId: gGoma.id, groupName: gGoma.name,
      roundId: 'rnd_goma_3', roundNumber: 3, userId: uGrace.id, userName: uGrace.fullName, userPhone: uGrace.phone,
      amount: 100, penaltyAmount: 0, feeAmount: 1.4, netAmount: 100, currency: 'USD',
      method: 'MPESA_DIRECT', operatorName: 'M-Pesa Vodacom RDC', providerTxId: 'MPE-CD-1192038',
      status: 'PAID', webhookStatus: 'ResultCode=0', createdAt: isoDaysAgo(2), updatedAt: isoDaysAgo(2),
    },
    {
      id: 'tx_4', idempotencyKey: 'idem_seed_4', groupId: gGoma.id, groupName: gGoma.name,
      roundId: 'rnd_goma_3', roundNumber: 3, userId: uEsperance.id, userName: uEsperance.fullName, userPhone: uEsperance.phone,
      amount: 50, penaltyAmount: 0, feeAmount: 0.8, netAmount: 50, currency: 'USD',
      method: 'MAISHAPAY', operatorName: 'MaishaPay (Airtel)', providerTxId: 'MPY-CD-448102',
      status: 'PAID', webhookStatus: 'VERIFIED_HMAC', createdAt: isoDaysAgo(1), updatedAt: isoDaysAgo(1),
    },
    {
      id: 'tx_5', idempotencyKey: 'idem_seed_5', groupId: gImani.id, groupName: gImani.name,
      roundId: 'rnd_imani_2', roundNumber: 2, userId: uAline.id, userName: uAline.fullName, userPhone: uAline.phone,
      amount: 50000, penaltyAmount: 0, feeAmount: 650, netAmount: 50000, currency: 'RWF',
      method: 'MTN_DIRECT', operatorName: 'MTN MoMo Rwanda', providerTxId: 'MTN-RW-9910421',
      status: 'PAID', webhookStatus: 'SUCCESSFUL', createdAt: isoDaysAgo(2), updatedAt: isoDaysAgo(2),
    },
    {
      id: 'tx_6', idempotencyKey: 'idem_seed_6', groupId: gImani.id, groupName: gImani.name,
      roundId: 'rnd_imani_2', roundNumber: 2, userId: uJean.id, userName: uJean.fullName, userPhone: uJean.phone,
      amount: 50000, penaltyAmount: 0, feeAmount: 650, netAmount: 50000, currency: 'RWF',
      method: 'MTN_DIRECT', operatorName: 'MTN MoMo Rwanda', providerTxId: 'MTN-RW-9910489',
      status: 'PAID', webhookStatus: 'SUCCESSFUL', createdAt: isoDaysAgo(1), updatedAt: isoDaysAgo(1),
    },
    {
      id: 'tx_7', idempotencyKey: 'idem_seed_7', groupId: gImani.id, groupName: gImani.name,
      roundId: 'rnd_imani_2', roundNumber: 2, userId: uMarie.id, userName: uMarie.fullName, userPhone: uMarie.phone,
      amount: 50000, penaltyAmount: 0, feeAmount: 1100, netAmount: 50000, currency: 'RWF',
      method: 'CINETPAY', operatorName: 'CinetPay Multi-Réseau', providerTxId: 'CIN-2201948',
      status: 'PAID', webhookStatus: 'ACCEPTED', createdAt: isoDaysAgo(1), updatedAt: isoDaysAgo(1),
    },
    {
      id: 'tx_8', idempotencyKey: 'idem_seed_8', groupId: gMotards.id, groupName: gMotards.name,
      roundId: 'rnd_moto_1', roundNumber: 1, userId: uThierry.id, userName: uThierry.fullName, userPhone: uThierry.phone,
      amount: 50, penaltyAmount: 0, feeAmount: 0.75, netAmount: 50, currency: 'USD',
      method: 'ORANGE_DIRECT', operatorName: 'Orange Money RDC', providerTxId: 'ORG-CD-330912',
      status: 'PAID', webhookStatus: 'SUCCESS', createdAt: isoDaysAgo(4), updatedAt: isoDaysAgo(4),
    },
    {
      id: 'tx_9', idempotencyKey: 'idem_seed_9', groupId: gMotards.id, groupName: gMotards.name,
      roundId: 'rnd_moto_1', roundNumber: 1, userId: uPatrick.id, userName: uPatrick.fullName, userPhone: uPatrick.phone,
      amount: 50, penaltyAmount: 0, feeAmount: 0, netAmount: 50, currency: 'USD',
      method: 'CASH', operatorName: 'Caisse Physique', providerTxId: 'CSH-2026-0091',
      status: 'PAID', webhookStatus: 'TREASURER_CONFIRMED', verifiedByUserId: uJean.id,
      createdAt: isoDaysAgo(3), updatedAt: isoDaysAgo(3),
    },
    {
      id: 'tx_10', idempotencyKey: 'idem_seed_10', groupId: gMotards.id, groupName: gMotards.name,
      roundId: 'rnd_moto_1', roundNumber: 1, userId: uJean.id, userName: uJean.fullName, userPhone: uJean.phone,
      amount: 50, penaltyAmount: 0, feeAmount: 0.6, netAmount: 50, currency: 'USD',
      method: 'AIRTEL_DIRECT', operatorName: 'Airtel Money RDC', providerTxId: 'AIR-CD-7721004',
      status: 'PAID', webhookStatus: 'VERIFIED_HMAC', createdAt: isoDaysAgo(2), updatedAt: isoDaysAgo(2),
    }
  );

  // 8. API Provider Logs
  providerLogs.push(
    {
      id: uid('log'), provider: 'AIRTEL_DIRECT', action: 'COLLECTION', mode: 'SANDBOX_SIMULATED',
      endpoint: 'POST https://openapiuat.airtel.cd/merchant/v2/payments/', statusCode: 200, txId: 'AIR-CD-8839201',
      message: 'USSD Push v2 validé par +243992165640 (100 USD)', timestamp: isoDaysAgo(4),
    },
    {
      id: uid('log'), provider: 'MTN_DIRECT', action: 'COLLECTION', mode: 'SANDBOX_SIMULATED',
      endpoint: 'POST /collection/v1_0/requesttopay', statusCode: 202, txId: 'MTN-RW-5519204',
      message: 'Callback SUCCESSFUL reçu pour X-Reference-Id', timestamp: isoDaysAgo(3),
    },
    {
      id: uid('log'), provider: 'MPESA_DIRECT', action: 'WEBHOOK', mode: 'SANDBOX_SIMULATED',
      endpoint: 'POST /mpesa/stkpush/v1/processrequest', statusCode: 200, txId: 'MPE-CD-1192038',
      message: 'STK Push ResultCode=0 confirmé', timestamp: isoDaysAgo(2),
    }
  );

  // 9. Chat Messages
  chatMessages.push(
    {
      id: 'msg_1', roomId: `group_${gGoma.id}`, senderId: uMarie.id, senderName: uMarie.fullName,
      senderRole: 'PRESIDENT', senderAvatar: uMarie.avatarUrl, type: 'TEXT',
      content: 'Bonjour chères mamans et membres ! Le Tour 3 (bénéficiaire : Espérance Mukamana) clôture dans 2 jours. Merci de finaliser vos cotisations via Airtel Money ou M-Pesa.',
      reactions: { '❤️': [uEsperance.id, uGrace.id], '👍': [uJean.id] },
      readBy: [uMarie.id, uJean.id, uEsperance.id, uGrace.id], isPinned: true, isDeleted: false, createdAt: isoDaysAgo(3),
    },
    {
      id: 'msg_2', roomId: `group_${gGoma.id}`, senderId: 'system', senderName: 'Tontine+ Système',
      senderRole: 'SUPER_ADMIN', type: 'SYSTEM',
      content: 'Grace Mutombo a payé 100 $ pour Tour 3 via M-Pesa Vodacom RDC (MPE-CD-1192038).',
      reactions: { '👍': [uMarie.id] }, readBy: [uMarie.id, uJean.id, uEsperance.id],
      isPinned: false, isDeleted: false, createdAt: isoDaysAgo(2),
    },
    {
      id: 'msg_3', roomId: `group_${gGoma.id}`, senderId: uEsperance.id, senderName: uEsperance.fullName,
      senderRole: 'MEMBER', type: 'TEXT',
      content: 'Merci beaucoup @Grace Mutombo et @Mama Marie Kavira ! J’ai déjà versé 50 $ sur MaishaPay, je complète les 50 $ restants ce soir.',
      reactions: { '🙏': [uMarie.id] }, readBy: [uMarie.id, uJean.id],
      isPinned: false, isDeleted: false, createdAt: isoDaysAgo(1),
    },
    {
      id: 'msg_4', roomId: `group_${gGoma.id}`, senderId: uMarie.id, senderName: uMarie.fullName,
      senderRole: 'PRESIDENT', senderAvatar: uMarie.avatarUrl, type: 'POLL',
      content: 'Sondage de groupe',
      pollQuestion: 'Souhaitez-vous avancer la remise du Tour 3 à samedi 10h au Marché Virunga ?',
      pollOptions: [
        { id: 'opt_yes', text: 'Oui, samedi 10h', voterIds: [uMarie.id, uEsperance.id, uGrace.id] },
        { id: 'opt_no', text: 'Non, garder la date prévue', voterIds: [uJean.id] },
      ],
      reactions: {}, readBy: [uMarie.id, uJean.id, uEsperance.id],
      isPinned: false, isDeleted: false, createdAt: isoDaysAgo(1),
    },
    {
      id: 'msg_dm_1', roomId: getDmRoomId(uPatrick.id, uMarie.id), senderId: uPatrick.id, senderName: uPatrick.fullName,
      senderRole: 'MEMBER', type: 'DELAY_REQUEST',
      content: 'Bonjour Présidente, je demande un délai de 2 jours pour régler ma part du Tour 3 suite à un retard de livraison.',
      delayRequestStatus: 'PENDING', delayDays: 2, delayRoundId: 'rnd_goma_3',
      reactions: {}, readBy: [uPatrick.id], isPinned: false, isDeleted: false,
      encryptedKeyId: 'AES256-KEY-GOMA-09', createdAt: isoDaysAgo(1),
    }
  );

  // 10. Notifications & Security Logs
  addNotification(
    uJean.id,
    'Cagnotte prête à distribuer',
    'Le Tour 2 de Likelemba des Mamans de Goma (500 USD) est collecté à 100%. Vous pouvez lancer le décaissement.',
    'WEBSOCKET',
    'ROUND'
  );
  addNotification(
    uPatrick.id,
    'Rappel Tour 3 dans 2 jours',
    'Votre cotisation de 100 USD pour le Tour 3 (Likelemba des Mamans de Goma) arrive à échéance.',
    'SMS',
    'ALERT'
  );
  addNotification(
    uThierry.id,
    'Demande d’adhésion en attente',
    'Aline Uwimana souhaite rejoindre Likelemba des Mamans de Goma.',
    'PUSH',
    'ROUND'
  );

  addSecurityLog('SYSTEM_SEED', 'INFO', 'Initialisation sécurisée BackendIntegre avec compte Super Admin Thierry Mlisho Sambya');
}

seedDatabase();

// ============================================================================
// EXPRESS APP & MIDDLEWARES
// ============================================================================

const app = express();
app.use(
  express.json({
    limit: '6mb',
    verify: (req, _res, buf) => {
      (req as AuthedRequest).rawBody = buf.toString('utf8');
    },
  })
);

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification requise' });
    return;
  }
  const token = header.slice(7);
  const decoded = verifyToken<{ sub: string; sid: string; role: UserRole; impersonatedBy?: string }>(token);
  if (!decoded || !decoded.sub) {
    res.status(401).json({ error: 'Jeton d’accès expiré ou invalide' });
    return;
  }
  const user = users.find((u) => u.id === decoded.sub);
  if (!user || (user.isSuspended && !decoded.impersonatedBy)) {
    res.status(403).json({ error: 'Compte introuvable ou suspendu' });
    return;
  }
  req.user = user;
  req.sessionId = decoded.sid;
  req.impersonatedBy = decoded.impersonatedBy;
  next();
}

function requireRole(allowed: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !allowed.includes(req.user.role)) {
      res.status(403).json({ error: 'Accès refusé pour ce rôle' });
      return;
    }
    next();
  };
}

function getUserGroupMembership(userId: string, groupId: string): GroupMember | undefined {
  return groupMembers.find(
    (m) => m.groupId === groupId && m.userId === userId && m.status === 'APPROVED'
  );
}

function canViewGroup(user: InternalUser, groupId: string): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'GUEST') return false;
  return Boolean(getUserGroupMembership(user.id, groupId));
}

function isGroupPresidentOrAdmin(user: InternalUser, group: TontineGroup): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (group.presidentId === user.id) return true;
  const member = getUserGroupMembership(user.id, group.id);
  return member?.groupRole === 'PRESIDENT';
}

function isGroupFinanceOfficer(user: InternalUser, group: TontineGroup): boolean {
  if (isGroupPresidentOrAdmin(user, group)) return true;
  if (group.treasurerId === user.id) return true;
  const member = getUserGroupMembership(user.id, group.id);
  return member?.groupRole === 'TREASURER';
}

// ============================================================================
// PUBLIC / GUEST OVERVIEW
// ============================================================================

app.get('/api/public/overview', (_req, res) => {
  res.json({
    appName: 'Tontine+',
    officialName: 'Tontine-Likilimba-Thierry',
    slogan: 'Likilimba na biso, avenir na biso',
    stats: {
      activeGroupsCount: groups.filter((g) => g.status === 'ACTIVE').length,
      totalMembersCount: users.filter((u) => u.role !== 'GUEST').length,
      supportedCountries: ['RDC', 'Rwanda', 'Cameroun', 'Côte d’Ivoire'],
      supportedOperatorsCount: providerConfigs.filter((p) => p.enabled).length,
    },
    rates: exchangeRates,
    adminContact,
    sampleGroups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      zone: g.zone,
      currency: g.currency,
      contributionAmount: g.contributionAmount,
      frequency: g.frequency,
      orderType: g.orderType,
      status: g.status,
    })),
  });
});

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================

app.post('/api/auth/login', (req: Request, res: Response) => {
  const { identifier, password, deviceFingerprint, deviceLabel } = req.body as {
    identifier?: string;
    password?: string;
    deviceFingerprint?: string;
    deviceLabel?: string;
  };

  if (!identifier || !password) {
    res.status(400).json({ error: 'Email ou téléphone et mot de passe requis' });
    return;
  }

  const normalized = identifier.trim().toLowerCase();
  const user = users.find(
    (u) => u.email.toLowerCase() === normalized || u.phone === identifier.trim()
  );

  if (!user) {
    addSecurityLog('LOGIN_FAILED', 'WARNING', `Tentative sur identifiant inconnu: ${identifier}`, req);
    res.status(401).json({ error: 'Identifiants incorrects' });
    return;
  }

  if (user.lockedUntil && Date.now() < user.lockedUntil) {
    const mins = Math.ceil((user.lockedUntil - Date.now()) / 60000);
    res.status(423).json({ error: `Compte verrouillé pour sécurité (${mins} min restantes)` });
    return;
  }

  if (user.isSuspended) {
    res.status(403).json({ error: 'Ce compte a été suspendu par le Super Admin' });
    return;
  }

  if (!verifySecret(password, user.passwordHash)) {
    user.failedAttempts += 1;
    if (user.failedAttempts >= 5) {
      user.lockedUntil = Date.now() + 15 * 60 * 1000;
      addSecurityLog('ACCOUNT_LOCKED', 'CRITICAL', `5 échecs de connexion — verrouillage 15 min`, req, user);
      res.status(423).json({ error: 'Compte verrouillé 15 minutes après 5 tentatives échouées' });
      return;
    }
    addSecurityLog('LOGIN_FAILED', 'WARNING', `Mot de passe invalide (${user.failedAttempts}/5)`, req, user);
    res.status(401).json({ error: `Identifiants incorrects (${5 - user.failedAttempts} essais restants)` });
    return;
  }

  user.failedAttempts = 0;
  user.lockedUntil = undefined;

  if (user.twoFactorEnabled) {
    const code = String(crypto.randomInt(100000, 999999));
    otpStore.push({
      code,
      target: user.phone,
      expiresAt: Date.now() + 5 * 60 * 1000,
      purpose: '2FA',
      userId: user.id,
    });
    const tempToken = signToken(
      {
        sub: user.id,
        purpose: '2FA_CHALLENGE',
        deviceFingerprint: deviceFingerprint || 'web-fp-01',
        deviceLabel: deviceLabel || 'Navigateur Web Tontine+',
      },
      5 * 60 * 1000
    );
    addSecurityLog('LOGIN_2FA_CHALLENGE', 'INFO', `Challenge OTP 2FA envoyé pour ${user.role}`, req, user);
    res.json({
      requires2FA: true,
      tempToken,
      simulatedOtp: code,
      accessToken: '',
      refreshToken: '',
      expiresIn: 0,
      user: sanitizeUser(user),
    });
    return;
  }

  const sessionId = uid('sess');
  sessions.unshift({
    id: sessionId,
    userId: user.id,
    deviceFingerprint: deviceFingerprint || 'web-fp-01',
    deviceLabel: deviceLabel || 'Navigateur Web Tontine+',
    ipAddress: (req.ip || '127.0.0.1').replace('::ffff:', ''),
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });

  const accessToken = signToken({ sub: user.id, sid: sessionId, role: user.role }, ACCESS_TOKEN_TTL_MS);
  const refreshToken = signToken({ sub: user.id, sid: sessionId, type: 'refresh' }, REFRESH_TOKEN_TTL_MS);
  refreshTokens.push({ token: refreshToken, userId: user.id, sessionId, expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS });

  addSecurityLog('LOGIN_SUCCESS', 'INFO', `Connexion réussie (${user.role})`, req, user);

  res.json({
    accessToken,
    refreshToken,
    expiresIn: 900,
    user: sanitizeUser(user),
  });
});

app.post('/api/auth/verify-2fa', (req: Request, res: Response) => {
  const { tempToken, code } = req.body as { tempToken?: string; code?: string };
  if (!tempToken || !code) {
    res.status(400).json({ error: 'Jeton temporaire et code OTP 2FA requis' });
    return;
  }
  const decoded = verifyToken<{
    sub: string;
    purpose: string;
    deviceFingerprint?: string;
    deviceLabel?: string;
  }>(tempToken);
  if (!decoded || decoded.purpose !== '2FA_CHALLENGE') {
    res.status(401).json({ error: 'Challenge 2FA expiré. Reconnectez-vous.' });
    return;
  }
  const user = users.find((u) => u.id === decoded.sub);
  if (!user || user.isSuspended) {
    res.status(403).json({ error: 'Compte introuvable ou suspendu' });
    return;
  }
  const otpIdx = otpStore.findIndex(
    (o) => o.userId === user.id && o.purpose === '2FA' && o.code === code.trim() && Date.now() <= o.expiresAt
  );
  if (otpIdx === -1) {
    addSecurityLog('LOGIN_2FA_FAILED', 'WARNING', 'Code OTP 2FA invalide', req, user);
    res.status(403).json({ error: 'Code OTP 2FA invalide ou expiré' });
    return;
  }
  otpStore.splice(otpIdx, 1);

  const sessionId = uid('sess');
  sessions.unshift({
    id: sessionId,
    userId: user.id,
    deviceFingerprint: decoded.deviceFingerprint || 'web-fp-01',
    deviceLabel: decoded.deviceLabel || 'Navigateur Web Tontine+',
    ipAddress: (req.ip || '127.0.0.1').replace('::ffff:', ''),
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });

  const accessToken = signToken({ sub: user.id, sid: sessionId, role: user.role }, ACCESS_TOKEN_TTL_MS);
  const refreshToken = signToken({ sub: user.id, sid: sessionId, type: 'refresh' }, REFRESH_TOKEN_TTL_MS);
  refreshTokens.push({ token: refreshToken, userId: user.id, sessionId, expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS });

  addSecurityLog('LOGIN_SUCCESS', 'INFO', `Connexion 2FA validée (${user.role})`, req, user);
  res.json({
    accessToken,
    refreshToken,
    expiresIn: 900,
    user: sanitizeUser(user),
  });
});

app.post('/api/auth/register', (req: Request, res: Response) => {
  const { firstName, lastName, middleName, phone, email, password, pin, zone, avatarUrl } = req.body as {
    firstName?: string;
    lastName?: string;
    middleName?: string;
    phone?: string;
    email?: string;
    password?: string;
    pin?: string;
    zone?: string;
    avatarUrl?: string;
  };

  if (!firstName || !lastName || !phone || !email || !password || !pin) {
    res.status(400).json({ error: 'Tous les champs obligatoires doivent être remplis' });
    return;
  }
  if (!isValidE164(phone)) {
    res.status(400).json({ error: 'Format téléphone E.164 invalide (ex: +243992165640)' });
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    res.status(400).json({ error: 'Le code PIN doit comporter exactement 4 chiffres' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères' });
    return;
  }
  if (users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase() || u.phone === phone.trim())) {
    res.status(409).json({ error: 'Un compte existe déjà avec cet email ou numéro' });
    return;
  }

  const fullName = [firstName.trim(), middleName?.trim(), lastName.trim()].filter(Boolean).join(' ');
  const newUser: InternalUser = {
    id: uid('usr'),
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    middleName: middleName?.trim(),
    fullName,
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    role: 'MEMBER',
    avatarUrl: avatarUrl || undefined,
    isVerified: false,
    twoFactorEnabled: false,
    biometricEnabled: false,
    trustScore: 85,
    zone: zone || 'Goma, RDC',
    createdAt: new Date().toISOString(),
    passwordHash: hashSecret(password),
    pinHash: hashSecret(pin),
    failedAttempts: 0,
  };
  users.push(newUser);

  const otpCode = String(crypto.randomInt(100000, 999999));
  otpStore.push({
    code: otpCode,
    target: newUser.phone,
    expiresAt: Date.now() + 5 * 60 * 1000,
    purpose: 'VERIFY',
    userId: newUser.id,
  });

  const sessionId = uid('sess');
  sessions.unshift({
    id: sessionId,
    userId: newUser.id,
    deviceFingerprint: 'web-new-device',
    deviceLabel: 'Nouvel appareil',
    ipAddress: (req.ip || '127.0.0.1').replace('::ffff:', ''),
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });

  const accessToken = signToken({ sub: newUser.id, sid: sessionId, role: newUser.role }, ACCESS_TOKEN_TTL_MS);
  const refreshToken = signToken({ sub: newUser.id, sid: sessionId, type: 'refresh' }, REFRESH_TOKEN_TTL_MS);
  refreshTokens.push({ token: refreshToken, userId: newUser.id, sessionId, expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS });

  addSecurityLog('USER_REGISTERED', 'INFO', `Nouveau membre inscrit: ${newUser.email}`, req, newUser);

  res.status(201).json({
    accessToken,
    refreshToken,
    expiresIn: 900,
    user: sanitizeUser(newUser),
    simulatedOtp: otpCode,
  });
});

app.post('/api/auth/send-otp', (req: Request, res: Response) => {
  const { target, purpose } = req.body as { target?: string; purpose?: 'VERIFY' | '2FA' | 'RESET_PIN' };
  if (!target) {
    res.status(400).json({ error: 'Téléphone ou email requis' });
    return;
  }
  const code = String(crypto.randomInt(100000, 999999));
  const user = users.find((u) => u.phone === target.trim() || u.email.toLowerCase() === target.trim().toLowerCase());
  otpStore.push({
    code,
    target: target.trim(),
    expiresAt: Date.now() + 5 * 60 * 1000,
    purpose: purpose || 'VERIFY',
    userId: user?.id,
  });
  res.json({ sent: true, expiresInSeconds: 300, simulatedOtp: code });
});

app.post('/api/auth/verify-otp', (req: Request, res: Response) => {
  const { target, code } = req.body as { target?: string; code?: string };
  if (!target || !code) {
    res.status(400).json({ error: 'Cible et code OTP requis' });
    return;
  }
  const idx = otpStore.findIndex(
    (o) => o.target === target.trim() && o.code === code.trim() && Date.now() <= o.expiresAt
  );
  if (idx === -1) {
    res.status(400).json({ error: 'Code OTP invalide ou expiré (5 min)' });
    return;
  }
  const rec = otpStore[idx];
  otpStore.splice(idx, 1);
  if (rec.userId) {
    const user = users.find((u) => u.id === rec.userId);
    if (user) user.isVerified = true;
  }
  res.json({ verified: true });
});

app.post('/api/auth/reset-pin', (req: Request, res: Response) => {
  const { identifier, otpCode, newPin } = req.body as {
    identifier?: string;
    otpCode?: string;
    newPin?: string;
  };
  if (!identifier || !otpCode || !newPin || !/^\d{4}$/.test(newPin)) {
    res.status(400).json({ error: 'Identifiant, code OTP et nouveau PIN à 4 chiffres requis' });
    return;
  }
  const user = users.find(
    (u) => u.email.toLowerCase() === identifier.trim().toLowerCase() || u.phone === identifier.trim()
  );
  if (!user) {
    res.status(404).json({ error: 'Compte introuvable' });
    return;
  }
  const idx = otpStore.findIndex(
    (o) =>
      (o.target === user.phone || o.target.toLowerCase() === user.email.toLowerCase()) &&
      o.code === otpCode.trim() &&
      Date.now() <= o.expiresAt
  );
  if (idx === -1) {
    res.status(400).json({ error: 'Code OTP invalide ou expiré' });
    return;
  }
  otpStore.splice(idx, 1);
  user.pinHash = hashSecret(newPin);
  addSecurityLog('PIN_RESET', 'WARNING', 'Réinitialisation du PIN via OTP', req, user);
  res.json({ success: true });
});

app.post('/api/auth/refresh', (req: Request, res: Response) => {
  const { refreshToken } = req.body as { refreshToken?: string };
  if (!refreshToken) {
    res.status(401).json({ error: 'Refresh token manquant' });
    return;
  }
  const idx = refreshTokens.findIndex((r) => r.token === refreshToken && Date.now() <= r.expiresAt);
  if (idx === -1) {
    res.status(401).json({ error: 'Refresh token invalide ou expiré' });
    return;
  }
  const rec = refreshTokens[idx];
  const user = users.find((u) => u.id === rec.userId);
  if (!user) {
    res.status(401).json({ error: 'Utilisateur introuvable' });
    return;
  }
  // Rotate refresh token
  refreshTokens.splice(idx, 1);
  const newAccess = signToken(
    {
      sub: user.id,
      sid: rec.sessionId,
      role: user.role,
      ...(rec.impersonatedBy ? { impersonatedBy: rec.impersonatedBy } : {}),
    },
    ACCESS_TOKEN_TTL_MS
  );
  const newRefresh = signToken(
    {
      sub: user.id,
      sid: rec.sessionId,
      type: 'refresh',
      ...(rec.impersonatedBy ? { impersonatedBy: rec.impersonatedBy } : {}),
    },
    REFRESH_TOKEN_TTL_MS
  );
  refreshTokens.push({
    token: newRefresh,
    userId: user.id,
    sessionId: rec.sessionId,
    impersonatedBy: rec.impersonatedBy,
    expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
  });

  const adminActor = rec.impersonatedBy ? users.find((u) => u.id === rec.impersonatedBy) : undefined;
  res.json({
    accessToken: newAccess,
    refreshToken: newRefresh,
    expiresIn: 900,
    user: sanitizeUser(user),
    impersonatedBy: adminActor ? sanitizeUser(adminActor) : null,
  });
});

app.post('/api/auth/verify-pin', requireAuth, (req: AuthedRequest, res: Response) => {
  const { pin } = req.body as { pin?: string };
  if (!pin || !req.user) {
    res.status(400).json({ error: 'PIN requis' });
    return;
  }
  if (!verifySecret(pin, req.user.pinHash)) {
    addSecurityLog('PIN_FAILED', 'WARNING', 'Échec de vérification PIN', req, req.user);
    res.status(403).json({ error: 'Code PIN incorrect' });
    return;
  }
  res.json({ valid: true });
});

app.patch('/api/auth/biometric', requireAuth, (req: AuthedRequest, res: Response) => {
  if (!req.user) return;
  const { enabled } = req.body as { enabled: boolean };
  req.user.biometricEnabled = Boolean(enabled);
  addSecurityLog('BIOMETRIC_TOGGLE', 'INFO', `Biométrie ${req.user.biometricEnabled ? 'activée' : 'désactivée'}`, req, req.user);
  res.json({ user: sanitizeUser(req.user) });
});

app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  if (!req.user) return;
  const { avatarUrl, zone, twoFactorEnabled } = req.body as {
    avatarUrl?: string;
    zone?: string;
    twoFactorEnabled?: boolean;
  };
  if (avatarUrl !== undefined) {
    req.user.avatarUrl = avatarUrl || undefined;
    groupMembers.filter((m) => m.userId === req.user!.id).forEach((m) => (m.avatarUrl = req.user!.avatarUrl));
  }
  if (zone && zone.trim()) req.user.zone = zone.trim();
  if (typeof twoFactorEnabled === 'boolean') req.user.twoFactorEnabled = twoFactorEnabled;
  res.json({ user: sanitizeUser(req.user) });
});

app.get('/api/auth/sessions', requireAuth, (req: AuthedRequest, res: Response) => {
  if (!req.user) return;
  res.json({ sessions: sessions.filter((s) => s.userId === req.user!.id) });
});

app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  if (!req.user) return;
  const idx = sessions.findIndex((s) => s.id === req.params.id && s.userId === req.user!.id);
  if (idx !== -1) sessions.splice(idx, 1);
  res.json({ ok: true });
});

// ============================================================================
// CURRENCIES & EXCHANGE RATES
// ============================================================================

app.get('/api/rates', requireAuth, (_req, res) => {
  res.json({ rates: exchangeRates });
});

app.patch('/api/rates', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const { currency, rateToUsd } = req.body as { currency?: CurrencyCode; rateToUsd?: number };
  if (!currency || !rateToUsd || rateToUsd <= 0) {
    res.status(400).json({ error: 'Devise et taux positif requis' });
    return;
  }
  const target = exchangeRates.find((r) => r.currency === currency);
  if (!target) {
    res.status(404).json({ error: 'Devise inconnue' });
    return;
  }
  target.rateToUsd = Number(rateToUsd);
  target.updatedAt = new Date().toISOString();
  target.updatedBy = req.user!.fullName;
  addSecurityLog('RATE_UPDATED', 'INFO', `Taux ${currency} mis à jour à ${rateToUsd}`, req, req.user);
  res.json({ rates: exchangeRates });
});

// ============================================================================
// GROUPS CRUD, INVITATIONS, MEMBERS
// ============================================================================

app.get('/api/groups', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.json({
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        description: g.description,
        zone: g.zone,
        currency: g.currency,
        contributionAmount: g.contributionAmount,
        frequency: g.frequency,
        orderType: g.orderType,
        status: g.status,
      })),
      members: [],
      rounds: [],
    });
    return;
  }

  const visibleGroups =
    user.role === 'SUPER_ADMIN'
      ? groups
      : groups.filter((g) => canViewGroup(user, g.id));

  const visibleIds = new Set(visibleGroups.map((g) => g.id));
  res.json({
    groups: visibleGroups,
    members: groupMembers.filter((m) => visibleIds.has(m.groupId)),
    rounds: rounds.filter((r) => visibleIds.has(r.groupId)),
    orderVotes: orderVotes.filter((v) => visibleIds.has(v.groupId)),
  });
});

app.post('/api/groups', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.status(403).json({ error: 'Un invité ne peut pas créer un groupe' });
    return;
  }
  const {
    name,
    description,
    zone,
    currency,
    contributionAmount,
    frequency,
    startDate,
    maxMembers,
    orderType,
    penaltyPercent,
    penaltyGraceDays,
    treasurerWithdrawalLimitUsd,
    rulesText,
    planId,
  } = req.body as Partial<TontineGroup>;

  if (!name || !contributionAmount || contributionAmount <= 0) {
    res.status(400).json({ error: 'Nom et montant de cotisation valide requis' });
    return;
  }

  const chosenPlan = getPlanById((planId as SaasPlanId) || 'STARTER');
  const requestedMax = Number(maxMembers) || chosenPlan.maxMembersPerGroup;
  const effectiveMaxMembers =
    user.role === 'SUPER_ADMIN'
      ? requestedMax
      : Math.min(requestedMax, chosenPlan.maxMembersPerGroup);

  const groupId = uid('grp');
  const cleanCode = name
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);
  const inviteCode = `${cleanCode || 'LIK'}-2026-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const newGroup: TontineGroup = {
    id: groupId,
    name: name.trim(),
    description: description?.trim() || 'Groupe de solidarité Tontine+',
    zone: zone || user.zone || 'Goma, RDC',
    currency: (currency as CurrencyCode) || 'USD',
    contributionAmount: Number(contributionAmount),
    frequency: frequency || 'MONTHLY',
    startDate: startDate || new Date().toISOString().slice(0, 10),
    maxMembers: effectiveMaxMembers,
    orderType: (orderType as GroupOrderType) || 'FIXED',
    orderLocked: false,
    penaltyPercent: Number(penaltyPercent ?? 5),
    penaltyGraceDays: Number(penaltyGraceDays ?? 2),
    treasurerWithdrawalLimitUsd: Number(treasurerWithdrawalLimitUsd ?? 500),
    rulesText: rulesText || 'Cotisation ponctuelle obligatoire. Solidarité et transparence.',
    inviteCode,
    status: 'ACTIVE',
    chatClosed: false,
    presidentId: user.id,
    treasurerId: user.id,
    currentCycleNumber: 1,
    planId: chosenPlan.id,
    subscriptionStatus: chosenPlan.monthlyPriceUsd === 0 ? 'ACTIVE' : 'TRIAL',
    createdAt: new Date().toISOString(),
  };

  groups.unshift(newGroup);
  saasSubscriptions.unshift({
    id: uid('sub'),
    groupId,
    groupName: newGroup.name,
    ownerUserId: user.id,
    ownerName: user.fullName,
    planId: chosenPlan.id,
    status: chosenPlan.monthlyPriceUsd === 0 ? 'ACTIVE' : 'TRIAL',
    monthlyFeeUsd: chosenPlan.monthlyPriceUsd,
    startedAt: new Date().toISOString(),
    renewsAt: new Date(Date.now() + (chosenPlan.monthlyPriceUsd === 0 ? 365 : 14) * 86400000)
      .toISOString()
      .slice(0, 10),
  });
  groupMembers.push({
    id: uid('gm'),
    groupId,
    userId: user.id,
    fullName: user.fullName,
    phone: user.phone,
    avatarUrl: user.avatarUrl,
    groupRole: 'PRESIDENT',
    status: 'APPROVED',
    queuePosition: 1,
    auctionBidAmount: 0,
    trustScore: user.trustScore,
    totalContributedUsd: 0,
    totalReceivedUsd: 0,
    hasReceivedMain: false,
    chatBanned: false,
    joinedAt: new Date().toISOString(),
  });

  // Auto-create Group Chat Welcome Message
  chatMessages.push({
    id: uid('msg'),
    roomId: `group_${groupId}`,
    senderId: 'system',
    senderName: 'Tontine+ Système',
    senderRole: 'SUPER_ADMIN',
    type: 'SYSTEM',
    content: `Salon de discussion créé pour "${newGroup.name}". Code d’invitation : ${inviteCode}.`,
    reactions: {},
    readBy: [user.id],
    isPinned: false,
    isDeleted: false,
    createdAt: new Date().toISOString(),
  });

  addSecurityLog('GROUP_CREATED', 'INFO', `Groupe créé: ${newGroup.name} (${inviteCode})`, req, user);
  res.status(201).json({ group: newGroup });
});

app.patch('/api/groups/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président ou Super Admin peut modifier le groupe' });
    return;
  }

  const allowedFields = [
    'name', 'description', 'zone', 'contributionAmount', 'frequency',
    'maxMembers', 'penaltyPercent', 'penaltyGraceDays', 'treasurerWithdrawalLimitUsd', 'rulesText', 'avatarUrl',
  ] as const;
  for (const f of allowedFields) {
    if (req.body[f] !== undefined) {
      (group as unknown as Record<string, unknown>)[f] = req.body[f];
    }
  }
  addSecurityLog('GROUP_UPDATED', 'INFO', `Paramètres du groupe "${group.name}" modifiés`, req, user);
  broadcastToRoom(`group_${group.id}`, { type: 'group:updated', payload: group });
  res.json({ group });
});

app.patch('/api/groups/:id/status', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  const { status, reason } = req.body as { status?: GroupStatus; reason?: string };
  if (!status) {
    res.status(400).json({ error: 'Statut requis' });
    return;
  }
  if (status === 'BLOCKED' && user.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Seul le Super Admin peut bloquer un groupe' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Action réservée au Président ou Super Admin' });
    return;
  }
  group.status = status;
  addSecurityLog('GROUP_STATUS_CHANGE', status === 'BLOCKED' ? 'CRITICAL' : 'WARNING', `${group.name} -> ${status}. Motif: ${reason || 'N/A'}`, req, user);
  res.json({ group });
});

app.delete('/api/groups/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const idx = groups.findIndex((g) => g.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  const group = groups[idx];
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Action réservée au Président ou Super Admin' });
    return;
  }
  const { pin, reason } = req.body as { pin?: string; reason?: string };
  if (!pin || !verifySecret(pin, user.pinHash)) {
    res.status(403).json({ error: 'PIN incorrect pour suppression' });
    return;
  }
  if (!reason || reason.trim().length < 3) {
    res.status(400).json({ error: 'Un motif de suppression est obligatoire' });
    return;
  }
  const hasActiveRound = rounds.some(
    (r) => r.groupId === group.id && (r.status === 'ACTIVE' || r.status === 'COLLECTED' || r.status === 'OVERDUE')
  );
  if (hasActiveRound) {
    res.status(409).json({ error: 'Impossible de supprimer un groupe ayant un tour en cours ou non distribué' });
    return;
  }
  groups.splice(idx, 1);
  addSecurityLog('GROUP_DELETED', 'CRITICAL', `Groupe ${group.name} supprimé. Motif: ${reason}`, req, user);
  res.json({ deleted: true });
});

app.post('/api/groups/join', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.status(403).json({ error: 'Créez un compte membre pour rejoindre un groupe' });
    return;
  }
  const { inviteCode } = req.body as { inviteCode?: string };
  if (!inviteCode) {
    res.status(400).json({ error: 'Code d’invitation requis' });
    return;
  }
  const group = groups.find((g) => g.inviteCode.toUpperCase() === inviteCode.trim().toUpperCase());
  if (!group) {
    res.status(404).json({ error: 'Code d’invitation invalide' });
    return;
  }
  if (group.status === 'BLOCKED') {
    res.status(403).json({ error: 'Ce groupe est bloqué par la plateforme' });
    return;
  }
  const existing = groupMembers.find((m) => m.groupId === group.id && m.userId === user.id);
  if (existing && existing.status !== 'LEFT' && existing.status !== 'REJECTED') {
    res.status(409).json({ error: `Vous êtes déjà enregistré dans ce groupe (${existing.status})` });
    return;
  }
  const approvedCount = groupMembers.filter((m) => m.groupId === group.id && m.status === 'APPROVED').length;
  if (approvedCount >= group.maxMembers) {
    res.status(409).json({ error: 'Le groupe a atteint son nombre maximum de membres' });
    return;
  }

  const newMember: GroupMember = {
    id: uid('gm'),
    groupId: group.id,
    userId: user.id,
    fullName: user.fullName,
    phone: user.phone,
    avatarUrl: user.avatarUrl,
    groupRole: 'MEMBER',
    status: 'PENDING',
    queuePosition: approvedCount + 1,
    auctionBidAmount: 0,
    trustScore: user.trustScore,
    totalContributedUsd: 0,
    totalReceivedUsd: 0,
    hasReceivedMain: false,
    chatBanned: false,
    joinedAt: new Date().toISOString(),
  };
  groupMembers.push(newMember);
  addNotification(
    group.presidentId,
    'Nouvelle demande d’adhésion',
    `${user.fullName} demande à rejoindre ${group.name}.`,
    'WEBSOCKET',
    'ROUND'
  );
  res.status(201).json({ member: newMember, groupName: group.name });
});

app.post('/api/groups/:id/members/:memberId/decision', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président peut valider ou refuser un membre' });
    return;
  }
  const member = groupMembers.find((m) => m.id === req.params.memberId && m.groupId === group.id);
  if (!member) {
    res.status(404).json({ error: 'Membre introuvable' });
    return;
  }
  const { decision, reason, groupRole } = req.body as {
    decision?: 'APPROVED' | 'REJECTED';
    reason?: string;
    groupRole?: 'TREASURER' | 'MEMBER';
  };
  if (decision === 'REJECTED') {
    member.status = 'REJECTED';
    member.rejectionReason = reason || 'Décision du comité';
    addNotification(member.userId, 'Demande refusée', `Votre demande pour ${group.name} a été refusée (${member.rejectionReason}).`, 'PUSH', 'ALERT');
  } else if (decision === 'APPROVED') {
    const plan = getPlanById(group.planId);
    const currentApproved = groupMembers.filter((m) => m.groupId === group.id && m.status === 'APPROVED');
    if (user.role !== 'SUPER_ADMIN' && currentApproved.length >= plan.maxMembersPerGroup) {
      res.status(402).json({
        error: `Limite du forfait SaaS ${plan.name} atteinte (${plan.maxMembersPerGroup} membres max). Passez au forfait supérieur.`,
      });
      return;
    }
    member.status = 'APPROVED';
    member.queuePosition = currentApproved.length + 1;
    if (groupRole) member.groupRole = groupRole;
    if (groupRole === 'TREASURER') group.treasurerId = member.userId;
    addNotification(member.userId, 'Adhésion validée', `Bienvenue dans ${group.name} !`, 'PUSH', 'ROUND');
    chatMessages.push({
      id: uid('msg'),
      roomId: `group_${group.id}`,
      senderId: 'system',
      senderName: 'Tontine+ Système',
      senderRole: 'SUPER_ADMIN',
      type: 'SYSTEM',
      content: `${member.fullName} a rejoint le groupe.`,
      reactions: {},
      readBy: [user.id],
      isPinned: false,
      isDeleted: false,
      createdAt: new Date().toISOString(),
    });
  }
  res.json({ member });
});

app.post('/api/groups/:id/leave', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  const member = getUserGroupMembership(user.id, group.id);
  if (!member) {
    res.status(404).json({ error: 'Vous n’êtes pas membre actif de ce groupe' });
    return;
  }
  const otherApproved = groupMembers.filter(
    (m) => m.groupId === group.id && m.status === 'APPROVED' && m.userId !== user.id
  );
  if (group.presidentId === user.id && otherApproved.length > 0) {
    res.status(409).json({
      error: 'Le Président ne peut pas quitter tant que d’autres membres sont actifs. Clôturez le cycle ou désignez un remplaçant.',
    });
    return;
  }
  const remainingRounds = rounds.filter(
    (r) => r.groupId === group.id && r.cycleNumber === group.currentCycleNumber && r.status !== 'DISTRIBUTED'
  );
  if (member.hasReceivedMain && remainingRounds.length > 0) {
    res.status(409).json({
      error: `Départ bloqué : vous avez déjà reçu votre main et il reste ${remainingRounds.length} tour(s) à cotiser (dette active).`,
    });
    return;
  }
  member.status = 'LEFT';
  addSecurityLog('MEMBER_LEFT', 'INFO', `${user.fullName} a quitté ${group.name}`, req, user);
  res.json({ left: true });
});

// ============================================================================
// MODULE 2 & 3 — CYCLES, ROUNDS & BENEFICIARY ORDER
// ============================================================================

function syncPendingCycleRoundsWithOrder(group: TontineGroup) {
  const cycleRounds = rounds
    .filter((r) => r.groupId === group.id && r.cycleNumber === group.currentCycleNumber)
    .sort((a, b) => a.roundNumber - b.roundNumber);

  const approvedSorted = groupMembers
    .filter((m) => m.groupId === group.id && m.status === 'APPROVED')
    .sort((a, b) => a.queuePosition - b.queuePosition);

  const receivedMembers = approvedSorted.filter((m) => m.hasReceivedMain);
  const waitingMembers = approvedSorted.filter((m) => !m.hasReceivedMain);
  const orderedPool = [...receivedMembers, ...waitingMembers];

  cycleRounds.forEach((r, idx) => {
    if ((r.status === 'PENDING' || r.status === 'ACTIVE') && orderedPool[idx]) {
      r.beneficiaryUserId = orderedPool[idx].userId;
      r.beneficiaryName = orderedPool[idx].fullName;
      r.beneficiaryPhone = orderedPool[idx].phone;
      r.beneficiaryAvatar = orderedPool[idx].avatarUrl;
    }
  });
}

app.post('/api/groups/:id/cycles', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président peut démarrer un cycle' });
    return;
  }

  const unfinished = rounds.some(
    (r) => r.groupId === group.id && r.cycleNumber === group.currentCycleNumber && r.status !== 'DISTRIBUTED'
  );
  if (unfinished) {
    res.status(409).json({
      error: 'Terminez et distribuez tous les tours du cycle en cours avant de générer le cycle suivant.',
    });
    return;
  }

  const approved = groupMembers
    .filter((m) => m.groupId === group.id && m.status === 'APPROVED')
    .sort((a, b) => a.queuePosition - b.queuePosition);

  if (approved.length < 2) {
    res.status(400).json({ error: 'Il faut au moins 2 membres approuvés pour générer les tours' });
    return;
  }

  const hasPreviousRounds = rounds.some((r) => r.groupId === group.id);
  const nextCycle = group.currentCycleNumber + (hasPreviousRounds ? 1 : 0);
  group.currentCycleNumber = nextCycle;
  if (hasPreviousRounds) {
    group.orderLocked = false;
    approved.forEach((m, idx) => {
      m.hasReceivedMain = false;
      m.auctionBidAmount = 0;
      m.queuePosition = idx + 1;
    });
  }

  const stepDays = group.frequency === 'WEEKLY' ? 7 : group.frequency === 'BIWEEKLY' ? 14 : 30;
  const start = new Date(hasPreviousRounds ? Date.now() : group.startDate || Date.now());
  const createdRounds: TontineRound[] = approved.map((m, idx) => {
    const due = new Date(start.getTime() + (idx + 1) * stepDays * 86400000);
    return {
      id: uid('rnd'),
      groupId: group.id,
      cycleNumber: nextCycle,
      roundNumber: idx + 1,
      beneficiaryUserId: m.userId,
      beneficiaryName: m.fullName,
      beneficiaryPhone: m.phone,
      beneficiaryAvatar: m.avatarUrl,
      dueDate: due.toISOString().slice(0, 10),
      expectedAmount: group.contributionAmount * approved.length,
      collectedAmount: 0,
      currency: group.currency,
      status: idx === 0 ? 'ACTIVE' : 'PENDING',
      postponeVotes: [],
    };
  });

  rounds.push(...createdRounds);
  broadcastToRoom(`group_${group.id}`, { type: 'group:updated', payload: group });
  res.status(201).json({ rounds: createdRounds, cycleNumber: nextCycle });
});

app.put('/api/groups/:id/order', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président modifie l’ordre (Trésorier non autorisé)' });
    return;
  }

  const { orderedMemberIds, pin, reason } = req.body as {
    orderedMemberIds?: string[];
    pin?: string;
    reason?: string;
  };
  if (!orderedMemberIds || !Array.isArray(orderedMemberIds)) {
    res.status(400).json({ error: 'Liste ordonnée requise' });
    return;
  }

  if (group.orderLocked) {
    // Requires 50%+1 vote + President PIN + reason
    const approvedCount = groupMembers.filter((m) => m.groupId === group.id && m.status === 'APPROVED').length;
    const vote = orderVotes.find((v) => v.groupId === group.id && v.status === 'APPROVED');
    if (!vote && approvedCount > 2) {
      res.status(409).json({
        error: 'L’ordre est verrouillé : un vote approuvé à 50%+1 des membres est requis avant modification.',
      });
      return;
    }
    if (!pin || !verifySecret(pin, user.pinHash)) {
      res.status(403).json({ error: 'PIN Président requis pour modifier un ordre verrouillé' });
      return;
    }
    if (!reason) {
      res.status(400).json({ error: 'Motif obligatoire pour modifier un ordre verrouillé' });
      return;
    }
    if (vote) vote.status = 'EXECUTED';
    addSecurityLog('LOCKED_ORDER_CHANGED', 'WARNING', `Ordre verrouillé modifié sur ${group.name}: ${reason}`, req, user);
  }

  orderedMemberIds.forEach((mId, idx) => {
    const member = groupMembers.find((m) => m.id === mId && m.groupId === group.id);
    if (member) member.queuePosition = idx + 1;
  });

  syncPendingCycleRoundsWithOrder(group);

  res.json({
    members: groupMembers.filter((m) => m.groupId === group.id),
    rounds: rounds.filter((r) => r.groupId === group.id),
  });
});

app.post('/api/groups/:id/order/random', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président peut lancer le tirage au sort' });
    return;
  }
  if (group.orderLocked) {
    res.status(409).json({ error: 'Ordre déjà verrouillé pour ce cycle' });
    return;
  }
  const received = groupMembers
    .filter((m) => m.groupId === group.id && m.status === 'APPROVED' && m.hasReceivedMain)
    .sort((a, b) => a.queuePosition - b.queuePosition);
  const waiting = groupMembers.filter(
    (m) => m.groupId === group.id && m.status === 'APPROVED' && !m.hasReceivedMain
  );
  for (let i = waiting.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [waiting[i], waiting[j]] = [waiting[j], waiting[i]];
  }
  const combined = [...received, ...waiting];
  combined.forEach((m, idx) => {
    m.queuePosition = idx + 1;
  });
  syncPendingCycleRoundsWithOrder(group);
  res.json({ drawnOrder: combined });
});

app.post('/api/groups/:id/order/lock', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président peut verrouiller l’ordre' });
    return;
  }
  const { pin } = req.body as { pin?: string };
  if (!pin || !verifySecret(pin, user.pinHash)) {
    res.status(403).json({ error: 'PIN Président requis' });
    return;
  }
  group.orderLocked = true;
  const sysMsg: ChatMessage = {
    id: uid('msg'),
    roomId: `group_${group.id}`,
    senderId: 'system',
    senderName: 'Tontine+ Système',
    senderRole: 'SUPER_ADMIN',
    type: 'SYSTEM',
    content: `Ordre des bénéficiaires verrouillé par ${user.fullName}.`,
    reactions: {},
    readBy: [user.id],
    isPinned: false,
    isDeleted: false,
    createdAt: new Date().toISOString(),
  };
  chatMessages.push(sysMsg);
  broadcastToRoom(`group_${group.id}`, { type: 'chat:message', payload: sysMsg });
  res.json({ group });
});

app.post('/api/groups/:id/order/vote', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group || !canViewGroup(user, group.id)) {
    res.status(403).json({ error: 'Accès refusé' });
    return;
  }
  const { reason } = req.body as { reason?: string };
  const approvedCount = groupMembers.filter((m) => m.groupId === group.id && m.status === 'APPROVED').length;
  const requiredVotes = Math.floor(approvedCount / 2) + 1;
  let vote = orderVotes.find((v) => v.groupId === group.id && v.status === 'OPEN');
  if (!vote) {
    vote = {
      id: uid('vote'),
      groupId: group.id,
      proposedReason: reason || 'Demande de réorganisation du tour',
      voterIds: [user.id],
      requiredVotes,
      status: 1 >= requiredVotes ? 'APPROVED' : 'OPEN',
      createdAt: new Date().toISOString(),
    };
    orderVotes.push(vote);
  } else if (!vote.voterIds.includes(user.id)) {
    vote.voterIds.push(user.id);
    if (vote.voterIds.length >= vote.requiredVotes) {
      vote.status = 'APPROVED';
    }
  }
  res.json({ vote });
});

app.post('/api/groups/:id/bids', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const group = groups.find((g) => g.id === req.params.id);
  if (!group || !canViewGroup(user, group.id)) {
    res.status(403).json({ error: 'Accès refusé' });
    return;
  }
  if (group.orderLocked) {
    res.status(409).json({ error: 'L’ordre du cycle est verrouillé : les enchères sont closes.' });
    return;
  }
  const { bidAmount } = req.body as { bidAmount?: number };
  if (bidAmount === undefined || bidAmount < 0) {
    res.status(400).json({ error: 'Montant d’enchère valide requis' });
    return;
  }
  const member = getUserGroupMembership(user.id, group.id);
  if (!member) {
    res.status(404).json({ error: 'Membre introuvable' });
    return;
  }
  if (member.hasReceivedMain) {
    res.status(409).json({ error: 'Vous avez déjà reçu votre main dans ce cycle.' });
    return;
  }
  member.auctionBidAmount = Number(bidAmount);
  // Re-rank non-received approved members by auctionBidAmount desc
  const eligible = groupMembers
    .filter((m) => m.groupId === group.id && m.status === 'APPROVED' && !m.hasReceivedMain)
    .sort((a, b) => b.auctionBidAmount - a.auctionBidAmount);
  const receivedCount = groupMembers.filter(
    (m) => m.groupId === group.id && m.status === 'APPROVED' && m.hasReceivedMain
  ).length;
  eligible.forEach((m, idx) => {
    m.queuePosition = receivedCount + idx + 1;
  });
  syncPendingCycleRoundsWithOrder(group);
  res.json({ members: groupMembers.filter((m) => m.groupId === group.id) });
});

app.post('/api/rounds/:id/postpone', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const round = rounds.find((r) => r.id === req.params.id);
  if (!round) {
    res.status(404).json({ error: 'Tour introuvable' });
    return;
  }
  if (!canViewGroup(user, round.groupId)) {
    res.status(403).json({ error: 'Accès refusé' });
    return;
  }
  const { reason, days } = req.body as { reason?: string; days?: number };
  if (!round.postponeVotes.includes(user.id)) {
    round.postponeVotes.push(user.id);
  }
  if (reason) round.postponeReason = reason;

  const approvedCount = groupMembers.filter((m) => m.groupId === round.groupId && m.status === 'APPROVED').length;
  const needed = Math.floor(approvedCount / 2) + 1;
  let postponed = false;
  if (round.postponeVotes.length >= needed) {
    const d = new Date(round.dueDate);
    d.setDate(d.getDate() + (Number(days) || 7));
    round.dueDate = d.toISOString().slice(0, 10);
    postponed = true;
    addSecurityLog('ROUND_POSTPONED', 'INFO', `Tour ${round.roundNumber} reporté (+${days || 7}j): ${reason || 'Vote 50%+1'}`, req, user);
  }
  res.json({ round, postponed, votesCount: round.postponeVotes.length, needed });
});

// ============================================================================
// MODULE 4 — PAYMENTS, 7 DIRECT OPERATORS, WEBHOOKS & PAYOUT DISBURSEMENT
// ============================================================================

app.get('/api/payments', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.json({ transactions: [] });
    return;
  }
  const visible =
    user.role === 'SUPER_ADMIN'
      ? transactions
      : transactions.filter((t) => canViewGroup(user, t.groupId));
  res.json({ transactions: visible });
});

function enrichProvider(p: PaymentProviderConfig): PaymentProviderConfig {
  const meta = OPERATOR_CATALOG[p.id];
  const missing = getMissingEnvVars(p.id);
  return {
    ...p,
    baseUrlSandbox: meta?.baseUrlSandbox,
    baseUrlLive: meta?.baseUrlLive,
    requiredEnvVars: meta?.requiredEnvVars || [],
    missingEnvVars: missing,
    webhookPath: meta?.webhookPath,
    hasCredentials: missing.length === 0,
  };
}

app.get('/api/providers', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({
    providers: providerConfigs.map(enrichProvider),
    logs: req.user?.role === 'SUPER_ADMIN' ? providerLogs : [],
  });
});

app.patch('/api/providers/:id', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const provider = providerConfigs.find((p) => p.id === req.params.id);
  if (!provider) {
    res.status(404).json({ error: 'Opérateur introuvable' });
    return;
  }
  if (req.body.enabled !== undefined) provider.enabled = Boolean(req.body.enabled);
  if (req.body.environment === 'sandbox' || req.body.environment === 'live') {
    provider.environment = req.body.environment;
  }
  addSecurityLog(
    'PROVIDER_CONFIG_UPDATED',
    'WARNING',
    `${provider.label} -> enabled=${provider.enabled}, env=${provider.environment}`,
    req,
    req.user
  );
  res.json({ provider: enrichProvider(provider) });
});

app.post('/api/providers/:id/test', requireAuth, requireRole(['SUPER_ADMIN']), async (req: AuthedRequest, res: Response) => {
  const provider = providerConfigs.find((p) => p.id === req.params.id);
  if (!provider) {
    res.status(404).json({ error: 'Opérateur introuvable' });
    return;
  }
  const result = await testOperatorConnection(provider.id, provider.environment);
  provider.lastTestResult = `${result.mode} · HTTP ${result.statusCode} · ${result.message}`;
  providerLogs.unshift({
    id: uid('log'),
    provider: provider.id,
    action: 'AUTH_TEST',
    mode: result.mode,
    endpoint: result.endpoint,
    statusCode: result.statusCode,
    txId: result.providerTxId,
    message: result.message,
    timestamp: new Date().toISOString(),
  });
  res.json({ result, provider: enrichProvider(provider) });
});

function resolveBestProviderRoute(requestedMethod?: PaymentMethod): PaymentProviderConfig {
  if (requestedMethod) {
    const exact = providerConfigs.find((p) => p.id === requestedMethod && p.enabled);
    if (exact) return exact;
  }
  const ordered = [...providerConfigs].filter((p) => p.enabled).sort((a, b) => a.priority - b.priority);
  return ordered[0] || providerConfigs[providerConfigs.length - 1];
}

function getOperatorDisplayName(method: PaymentMethod, operatorHint?: string): string {
  if (operatorHint) return operatorHint;
  const map: Record<PaymentMethod, string> = {
    AIRTEL_DIRECT: 'Airtel Money Direct',
    MTN_DIRECT: 'MTN MoMo Direct',
    ORANGE_DIRECT: 'Orange Money Direct',
    MPESA_DIRECT: 'M-Pesa Daraja / Vodacom',
    WAVE_DIRECT: 'Wave Direct',
    MOOV_DIRECT: 'Moov Money Direct',
    MAISHAPAY: 'MaishaPay Gateway',
    CINETPAY: 'CinetPay Agrégateur',
    FLUTTERWAVE: 'Flutterwave',
    MOBILE_MANUAL: 'Mobile Money Manuel',
    CASH: 'Cash / Espèces',
  };
  return map[method];
}

function finalizePaidTransaction(tx: PaymentTransaction) {
  if (tx.status === 'PAID') return;
  tx.status = 'PAID';
  tx.updatedAt = new Date().toISOString();

  const round = rounds.find((r) => r.id === tx.roundId);
  if (round) {
    round.collectedAmount += tx.amount;
    if (round.collectedAmount >= round.expectedAmount) {
      round.status = 'COLLECTED';
    } else if (round.status === 'PENDING') {
      round.status = 'ACTIVE';
    }
    broadcastToRoom(`group_${round.groupId}`, { type: 'round:updated', payload: round });
  }

  const group = groups.find((g) => g.id === tx.groupId);
  const usdRate = exchangeRates.find((r) => r.currency === tx.currency)?.rateToUsd || 1;
  const member = groupMembers.find((m) => m.groupId === tx.groupId && m.userId === tx.userId);
  if (member) {
    member.totalContributedUsd += Number((tx.amount / usdRate).toFixed(2));
    member.trustScore =
      tx.penaltyAmount > 0
        ? Math.max(40, member.trustScore - 2)
        : Math.min(100, member.trustScore + 1);
  }
  const payerRecord = users.find((u) => u.id === tx.userId);
  if (payerRecord) {
    payerRecord.trustScore =
      tx.penaltyAmount > 0
        ? Math.max(40, payerRecord.trustScore - 2)
        : Math.min(100, payerRecord.trustScore + 1);
  }

  // System message in group chat
  const sysMsg: ChatMessage = {
    id: uid('msg'),
    roomId: `group_${tx.groupId}`,
    senderId: 'system',
    senderName: 'Tontine+ Système',
    senderRole: 'SUPER_ADMIN',
    type: 'SYSTEM',
    content: `${tx.userName} a payé ${tx.amount.toLocaleString()} ${tx.currency} pour Tour ${tx.roundNumber} via ${tx.operatorName} (${tx.providerTxId}).`,
    reactions: {},
    readBy: [tx.userId],
    isPinned: false,
    isDeleted: false,
    createdAt: new Date().toISOString(),
  };
  chatMessages.push(sysMsg);
  broadcastToRoom(`group_${tx.groupId}`, { type: 'chat:message', payload: sysMsg });

  if (round && round.status === 'COLLECTED' && group) {
    const fullMsg: ChatMessage = {
      id: uid('msg'),
      roomId: `group_${tx.groupId}`,
      senderId: 'system',
      senderName: 'Tontine+ Système',
      senderRole: 'SUPER_ADMIN',
      type: 'SYSTEM',
      content: `Tour ${round.roundNumber} collecté à 100% (${round.expectedAmount.toLocaleString()} ${round.currency}). Prêt à distribuer à ${round.beneficiaryName}.`,
      reactions: { '🎉': [tx.userId] },
      readBy: [],
      isPinned: false,
      isDeleted: false,
      createdAt: new Date().toISOString(),
    };
    chatMessages.push(fullMsg);
    broadcastToRoom(`group_${tx.groupId}`, { type: 'chat:message', payload: fullMsg });
    addNotification(
      group.treasurerId,
      'Cagnotte prête à distribuer',
      `Le Tour ${round.roundNumber} de ${group.name} est complet.`,
      'WEBSOCKET',
      'ROUND'
    );
  }

  addNotification(
    tx.userId,
    'Paiement confirmé',
    `Reçu ${tx.providerTxId} : ${tx.amount.toLocaleString()} ${tx.currency} pour Tour ${tx.roundNumber}.`,
    'PUSH',
    'PAYMENT'
  );
  if (adminContact.receivePaymentAlerts && tx.userId !== 'usr_thierry_admin') {
    addNotification(
      'usr_thierry_admin',
      `Cotisation reçue (${adminContact.adminPhone})`,
      `${tx.userName} a payé ${tx.amount.toLocaleString()} ${tx.currency} dans ${tx.groupName} (Tour ${tx.roundNumber}) — Réf ${tx.providerTxId}.`,
      'SMS',
      'PAYMENT'
    );
  }
  broadcastToRoom(`group_${tx.groupId}`, { type: 'payment:updated', payload: tx });
}

app.post('/api/payments/initiate', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.status(403).json({ error: 'Invité non autorisé à payer' });
    return;
  }

  const idempotencyKey =
    (req.headers['idempotency-key'] as string) || (req.body.idempotencyKey as string);
  if (!idempotencyKey) {
    res.status(400).json({ error: 'En-tête Idempotency-Key obligatoire pour éviter double débit' });
    return;
  }

  const existingIdem = transactions.find((t) => t.idempotencyKey === idempotencyKey);
  if (existingIdem) {
    res.json({ transaction: existingIdem, deduplicated: true });
    return;
  }

  const {
    groupId,
    roundId,
    method,
    operatorHint,
    phone,
    amount,
    pin,
    manualRef,
    receiptAttachment,
    forMemberUserId,
  } = req.body as {
    groupId?: string;
    roundId?: string;
    method?: PaymentMethod;
    operatorHint?: string;
    phone?: string;
    amount?: number;
    pin?: string;
    manualRef?: string;
    receiptAttachment?: string;
    forMemberUserId?: string;
  };

  if (!groupId || !roundId || !amount || amount <= 0) {
    res.status(400).json({ error: 'Groupe, tour et montant positif requis' });
    return;
  }

  const group = groups.find((g) => g.id === groupId);
  const round = rounds.find((r) => r.id === roundId && r.groupId === groupId);
  if (!group || !round) {
    res.status(404).json({ error: 'Groupe ou tour introuvable' });
    return;
  }
  if (round.status === 'DISTRIBUTED') {
    res.status(409).json({ error: 'Ce tour a déjà été distribué au bénéficiaire' });
    return;
  }
  if (round.status === 'COLLECTED' || round.collectedAmount >= round.expectedAmount) {
    res.status(409).json({ error: 'Ce tour est déjà collecté à 100% et attend son décaissement' });
    return;
  }
  if (group.status === 'BLOCKED' || group.status === 'PAUSED') {
    res.status(409).json({ error: `Les paiements sont désactivés (statut groupe: ${group.status})` });
    return;
  }
  if (group.subscriptionStatus === 'SUSPENDED') {
    res.status(402).json({ error: 'Abonnement SaaS du groupe suspendu. Renouvelez le forfait pour réactiver les paiements.' });
    return;
  }
  if (!canViewGroup(user, groupId)) {
    res.status(403).json({ error: 'Vous n’êtes pas membre de ce groupe' });
    return;
  }

  if (!pin || !verifySecret(pin, user.pinHash)) {
    addSecurityLog('PAYMENT_PIN_FAILED', 'WARNING', `PIN invalide lors du paiement sur ${group.name}`, req, user);
    res.status(403).json({ error: 'Code PIN à 4 chiffres incorrect' });
    return;
  }

  const resolvedProvider = resolveBestProviderRoute(method);
  const isManual = resolvedProvider.id === 'CASH' || resolvedProvider.id === 'MOBILE_MANUAL';

  if (isManual && !isGroupFinanceOfficer(user, group)) {
    res.status(403).json({ error: 'Seul le Trésorier ou Président peut enregistrer un paiement Cash/Manuel' });
    return;
  }

  const payerUser =
    forMemberUserId && isGroupFinanceOfficer(user, group)
      ? users.find((u) => u.id === forMemberUserId) || user
      : user;

  const targetPhone = (phone || payerUser.phone).trim();
  if (!isManual && !isValidE164(targetPhone)) {
    res.status(400).json({ error: 'Numéro Mobile Money E.164 invalide (ex: +243992165640)' });
    return;
  }

  // Automatic overdue penalty calculation
  const dueMs = new Date(round.dueDate).getTime();
  const graceMs = group.penaltyGraceDays * 86400000;
  const isLate = Date.now() > dueMs + graceMs;
  const penaltyAmount = isLate ? Number(((Number(amount) * group.penaltyPercent) / 100).toFixed(2)) : 0;
  const feeAmount = Number(((Number(amount) * resolvedProvider.feePercent) / 100).toFixed(2));

  const appOrigin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  const meta = OPERATOR_CATALOG[resolvedProvider.id];
  const callbackUrl = `${appOrigin}${meta?.webhookPath || '/api/webhooks/operator/generic'}`;
  const reference = `TONTINE-${group.inviteCode}-T${round.roundNumber}-${Date.now().toString().slice(-6)}`;

  let providerTxId =
    manualRef?.trim() ||
    `${resolvedProvider.id.slice(0, 3)}-${Date.now().toString().slice(-6)}-${crypto.randomInt(100, 999)}`;
  let callMode: 'LIVE_HTTP' | 'SANDBOX_SIMULATED' = 'SANDBOX_SIMULATED';
  let callEndpoint = resolvedProvider.endpointSummary;
  let callStatusCode = 200;
  let callMessage = `Paiement manuel enregistré par ${user.fullName}`;
  let initialStatus: PaymentTransaction['status'] = 'PENDING_USSD';
  let finalizeImmediately = isManual;
  let checkoutUrl: string | undefined;

  if (!isManual) {
    const opRes = await executeOperatorCollection(resolvedProvider.id, {
      reference,
      phone: targetPhone,
      amount: Number(amount) + penaltyAmount,
      currency: group.currency,
      description: `Cotisation ${group.name} Tour ${round.roundNumber}`,
      callbackUrl,
      returnUrl: appOrigin,
      environment: resolvedProvider.environment,
    });
    providerTxId = opRes.providerTxId;
    callMode = opRes.mode;
    callEndpoint = opRes.endpoint;
    callStatusCode = opRes.statusCode;
    callMessage = opRes.message;
    if (opRes.status === 'PAID') {
      finalizeImmediately = true;
      initialStatus = 'PENDING_USSD';
    } else {
      initialStatus = opRes.status;
    }
    checkoutUrl = opRes.checkoutUrl;
  }

  const tx: PaymentTransaction = {
    id: uid('tx'),
    idempotencyKey,
    groupId: group.id,
    groupName: group.name,
    roundId: round.id,
    roundNumber: round.roundNumber,
    userId: payerUser.id,
    userName: payerUser.fullName,
    userPhone: targetPhone,
    amount: Number(amount),
    penaltyAmount,
    feeAmount,
    netAmount: Number(amount),
    currency: group.currency,
    method: resolvedProvider.id,
    operatorName: getOperatorDisplayName(resolvedProvider.id, operatorHint),
    providerTxId,
    status: initialStatus,
    receiptAttachment,
    webhookStatus: isManual
      ? 'TREASURER_CONFIRMED'
      : callMode === 'LIVE_HTTP'
      ? `LIVE_API_HTTP_${callStatusCode}`
      : 'AWAITING_USSD_PIN',
    verifiedByUserId: isManual ? user.id : undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  transactions.unshift(tx);

  providerLogs.unshift({
    id: uid('log'),
    provider: resolvedProvider.id,
    action: 'COLLECTION',
    mode: callMode,
    endpoint: callEndpoint,
    statusCode: callStatusCode,
    txId: providerTxId,
    message: callMessage,
    timestamp: new Date().toISOString(),
  });

  if (finalizeImmediately) {
    finalizePaidTransaction(tx);
  } else {
    broadcastToRoom(`group_${group.id}`, { type: 'payment:updated', payload: tx });
    if (callMode === 'SANDBOX_SIMULATED' && tx.status === 'PENDING_USSD') {
      setTimeout(() => {
        if (tx.status === 'PENDING_USSD') {
          tx.webhookStatus = 'SANDBOX_WEBHOOK_OK';
          finalizePaidTransaction(tx);
          providerLogs.unshift({
            id: uid('log'),
            provider: resolvedProvider.id,
            action: 'WEBHOOK',
            mode: 'SANDBOX_SIMULATED',
            endpoint: meta?.webhookPath || `/api/webhooks/operator/${resolvedProvider.id.toLowerCase()}`,
            statusCode: 200,
            txId: tx.providerTxId,
            message: `Webhook confirmé pour ${tx.userPhone} (${tx.amount} ${tx.currency})`,
            timestamp: new Date().toISOString(),
          });
        }
      }, 2200);
    }
  }

  res.status(201).json({
    transaction: tx,
    routedProvider: enrichProvider(resolvedProvider),
    apiMode: callMode,
    checkoutUrl,
  });
});

app.get('/api/payments/:id/verify', requireAuth, async (req: AuthedRequest, res: Response) => {
  const tx = transactions.find((t) => t.id === req.params.id);
  if (!tx) {
    res.status(404).json({ error: 'Transaction introuvable' });
    return;
  }
  if (!canViewGroup(req.user!, tx.groupId) && req.user!.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Accès refusé' });
    return;
  }
  const provider = providerConfigs.find((p) => p.id === tx.method);
  const verifyRes = await executeOperatorVerify(
    tx.method,
    tx.providerTxId,
    provider?.environment || 'sandbox'
  );

  if ((tx.status === 'PENDING_USSD' || tx.status === 'INITIATED') && verifyRes.status === 'PAID') {
    tx.webhookStatus =
      verifyRes.mode === 'LIVE_HTTP' ? 'VERIFY_LIVE_API_CONFIRMED' : 'VERIFY_API_CONFIRMED';
    finalizePaidTransaction(tx);
  } else if (verifyRes.status === 'FAILED' && tx.status !== 'PAID') {
    tx.status = 'FAILED';
    tx.webhookStatus = 'VERIFY_API_FAILED';
    tx.updatedAt = new Date().toISOString();
    broadcastToRoom(`group_${tx.groupId}`, { type: 'payment:updated', payload: tx });
  }

  providerLogs.unshift({
    id: uid('log'),
    provider: tx.method,
    action: 'VERIFY',
    mode: verifyRes.mode,
    endpoint: verifyRes.endpoint,
    statusCode: verifyRes.statusCode,
    txId: tx.providerTxId,
    message: verifyRes.message,
    timestamp: new Date().toISOString(),
  });
  res.json({ transaction: tx, verifyResult: verifyRes });
});

// Public Operator Webhooks (Airtel, MTN, Orange, M-Pesa, Wave, Moov, MaishaPay, CinetPay, Flutterwave)
app.post('/api/webhooks/operator/:provider', (req: AuthedRequest, res: Response) => {
  const slug = String(req.params.provider || '').toLowerCase();
  const rawBody = req.rawBody || JSON.stringify(req.body || {});
  if (!verifyOperatorWebhookSignature(slug, req.headers, rawBody)) {
    addSecurityLog('WEBHOOK_SIG_INVALID', 'CRITICAL', `Signature webhook invalide pour ${slug}`, req);
    res.status(401).json({ error: 'Signature webhook invalide' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  let txRef = '';
  let isSuccess = false;
  let isFailed = false;

  if (slug === 'mpesa') {
    const stk = (body.Body as { stkCallback?: { CheckoutRequestID?: string; ResultCode?: number } })?.stkCallback;
    txRef = String(stk?.CheckoutRequestID || body.CheckoutRequestID || '');
    isSuccess = stk?.ResultCode === 0 || body.ResultCode === 0;
    isFailed = stk?.ResultCode !== undefined && stk.ResultCode !== 0;
  } else if (slug === 'airtel') {
    const trx = body.transaction as { id?: string; status_code?: string } | undefined;
    txRef = String(trx?.id || body.transaction_id || '');
    isSuccess = trx?.status_code === 'TS' || body.status === 'SUCCESS';
    isFailed = trx?.status_code === 'TF';
  } else if (slug === 'mtn') {
    txRef = String(req.headers['x-reference-id'] || body.referenceId || body.externalId || '');
    isSuccess = body.status === 'SUCCESSFUL';
    isFailed = body.status === 'FAILED';
  } else {
    txRef = String(
      body.transaction_id ||
        body.transactionId ||
        body.tx_ref ||
        body.client_reference ||
        body.pay_token ||
        body.id ||
        ''
    );
    const st = String(body.status || '').toUpperCase();
    isSuccess = ['PAID', 'SUCCESS', 'SUCCESSFUL', 'ACCEPTED', 'COMPLETE'].includes(st);
    isFailed = ['FAILED', 'REFUSED', 'CANCELLED', 'EXPIRED'].includes(st);
  }

  const tx = transactions.find((t) => t.providerTxId === txRef || t.id === txRef);
  if (!tx) {
    res.status(200).json({ received: true, matched: false });
    return;
  }

  // Idempotency: ignore already-paid webhooks cleanly
  if (tx.status === 'PAID') {
    res.status(200).json({ received: true, deduplicated: true });
    return;
  }

  if (isSuccess) {
    tx.webhookStatus = `WEBHOOK_${slug.toUpperCase()}_OK`;
    finalizePaidTransaction(tx);
  } else if (isFailed) {
    tx.status = 'FAILED';
    tx.webhookStatus = `WEBHOOK_${slug.toUpperCase()}_FAILED`;
    tx.updatedAt = new Date().toISOString();
    broadcastToRoom(`group_${tx.groupId}`, { type: 'payment:updated', payload: tx });
  }

  providerLogs.unshift({
    id: uid('log'),
    provider: tx.method,
    action: 'WEBHOOK',
    mode: 'LIVE_HTTP',
    endpoint: `/api/webhooks/operator/${slug}`,
    statusCode: 200,
    txId: tx.providerTxId,
    message: `Webhook ${slug} reçu -> statut ${tx.status}`,
    timestamp: new Date().toISOString(),
  });

  res.status(200).json({ received: true, status: tx.status });
});

app.post('/api/payments/:id/refund', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const tx = transactions.find((t) => t.id === req.params.id);
  if (!tx) {
    res.status(404).json({ error: 'Transaction introuvable' });
    return;
  }
  const group = groups.find((g) => g.id === tx.groupId);
  if (!group || !isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président ou Super Admin peut contrepasser un paiement' });
    return;
  }
  const { pin, reason } = req.body as { pin?: string; reason?: string };
  if (!pin || !verifySecret(pin, user.pinHash)) {
    res.status(403).json({ error: 'PIN Président requis pour remboursement' });
    return;
  }
  if (!reason || reason.trim().length < 3) {
    res.status(400).json({ error: 'Motif obligatoire pour remboursement / contrepassation' });
    return;
  }
  if (tx.status === 'REFUNDED') {
    res.status(409).json({ error: 'Transaction déjà remboursée' });
    return;
  }

  if (tx.status === 'PAID') {
    const round = rounds.find((r) => r.id === tx.roundId);
    if (round) {
      round.collectedAmount = Math.max(0, round.collectedAmount - tx.amount);
      if (round.status === 'COLLECTED' && round.collectedAmount < round.expectedAmount) {
        round.status = 'ACTIVE';
      }
      broadcastToRoom(`group_${round.groupId}`, { type: 'round:updated', payload: round });
    }
    const usdRate = exchangeRates.find((r) => r.currency === tx.currency)?.rateToUsd || 1;
    const member = groupMembers.find((m) => m.groupId === tx.groupId && m.userId === tx.userId);
    if (member) {
      member.totalContributedUsd = Math.max(
        0,
        Number((member.totalContributedUsd - tx.amount / usdRate).toFixed(2))
      );
    }
  }
  tx.status = 'REFUNDED';
  tx.refundReason = reason.trim();
  tx.webhookStatus = 'REFUND_CONTREPASSATION';
  tx.updatedAt = new Date().toISOString();

  addSecurityLog('PAYMENT_REFUNDED', 'WARNING', `Contrepassation ${tx.providerTxId}: ${reason}`, req, user);
  broadcastToRoom(`group_${tx.groupId}`, { type: 'payment:updated', payload: tx });
  res.json({ transaction: tx });
});

app.post('/api/rounds/:id/distribute', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const round = rounds.find((r) => r.id === req.params.id);
  if (!round) {
    res.status(404).json({ error: 'Tour introuvable' });
    return;
  }
  const group = groups.find((g) => g.id === round.groupId);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupFinanceOfficer(user, group)) {
    res.status(403).json({ error: 'Seul le Trésorier ou Président peut lancer la distribution' });
    return;
  }
  if (round.status === 'DISTRIBUTED') {
    res.status(409).json({ error: 'Cette main a déjà été distribuée' });
    return;
  }
  if (round.collectedAmount <= 0 || round.status === 'PENDING') {
    res.status(409).json({ error: 'Aucune cotisation collectée pour distribuer ce tour' });
    return;
  }

  const { method, treasurerPin, presidentPin } = req.body as {
    method?: PaymentMethod;
    treasurerPin?: string;
    presidentPin?: string;
  };

  if (!treasurerPin || !verifySecret(treasurerPin, user.pinHash)) {
    res.status(403).json({ error: 'PIN Trésorier invalide' });
    return;
  }

  const usdRate = exchangeRates.find((r) => r.currency === round.currency)?.rateToUsd || 1;
  const amountUsd = round.collectedAmount / usdRate;

  if (amountUsd > group.treasurerWithdrawalLimitUsd && !isGroupPresidentOrAdmin(user, group)) {
    const pres = users.find((u) => u.id === group.presidentId);
    if (!presidentPin || !pres || !verifySecret(presidentPin, pres.pinHash)) {
      res.status(403).json({
        error: `Double validation requise : le montant (${amountUsd.toFixed(0)} USD) dépasse la limite Trésorier (${group.treasurerWithdrawalLimitUsd} USD). Saisissez le PIN Président.`,
      });
      return;
    }
  }

  const provider = resolveBestProviderRoute(method || 'AIRTEL_DIRECT');
  const appOrigin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  const meta = OPERATOR_CATALOG[provider.id];
  const payoutRes = await executeOperatorDisbursement(provider.id, {
    reference: `PAYOUT-${group.inviteCode}-T${round.roundNumber}-${Date.now().toString().slice(-5)}`,
    phone: round.beneficiaryPhone,
    amount: round.collectedAmount,
    currency: round.currency,
    beneficiaryName: round.beneficiaryName,
    callbackUrl: `${appOrigin}${meta?.webhookPath || '/api/webhooks/operator/generic'}`,
    environment: provider.environment,
  });

  if (!payoutRes.ok) {
    providerLogs.unshift({
      id: uid('log'),
      provider: provider.id,
      action: 'DISBURSEMENT',
      mode: payoutRes.mode,
      endpoint: payoutRes.endpoint,
      statusCode: payoutRes.statusCode,
      txId: payoutRes.providerTxId,
      message: payoutRes.message,
      timestamp: new Date().toISOString(),
    });
    res.status(502).json({ error: `Échec API opérateur : ${payoutRes.message}` });
    return;
  }

  const payoutTxId = payoutRes.providerTxId;

  round.status = 'DISTRIBUTED';
  round.payoutStatus = 'SUCCESS';
  round.payoutMethod = provider.id;
  round.payoutTxId = payoutTxId;
  round.payoutDate = new Date().toISOString();

  const benefMember = groupMembers.find(
    (m) => m.groupId === group.id && m.userId === round.beneficiaryUserId
  );
  if (benefMember) {
    benefMember.hasReceivedMain = true;
    benefMember.totalReceivedUsd += Number(amountUsd.toFixed(2));
  }

  // Advance next pending round to ACTIVE or notify cycle completion
  const nextRound = rounds
    .filter((r) => r.groupId === group.id && r.cycleNumber === round.cycleNumber && r.status === 'PENDING')
    .sort((a, b) => a.roundNumber - b.roundNumber)[0];
  if (nextRound) {
    nextRound.status = 'ACTIVE';
    broadcastToRoom(`group_${group.id}`, { type: 'round:updated', payload: nextRound });
  } else {
    const cycleCompleteMsg: ChatMessage = {
      id: uid('msg'),
      roomId: `group_${group.id}`,
      senderId: 'system',
      senderName: 'Tontine+ Système',
      senderRole: 'SUPER_ADMIN',
      type: 'SYSTEM',
      content: `Cycle ${round.cycleNumber} terminé ! Tous les membres ont pris leur main. Le Président peut lancer le cycle suivant.`,
      reactions: { '🎉': [user.id] },
      readBy: [],
      isPinned: false,
      isDeleted: false,
      createdAt: new Date().toISOString(),
    };
    chatMessages.push(cycleCompleteMsg);
    broadcastToRoom(`group_${group.id}`, { type: 'chat:message', payload: cycleCompleteMsg });
    broadcastToRoom(`group_${group.id}`, { type: 'group:updated', payload: group });
  }

  providerLogs.unshift({
    id: uid('log'),
    provider: provider.id,
    action: 'DISBURSEMENT',
    mode: payoutRes.mode,
    endpoint: payoutRes.endpoint,
    statusCode: payoutRes.statusCode,
    txId: payoutTxId,
    message: payoutRes.message,
    timestamp: new Date().toISOString(),
  });

  const sysMsg: ChatMessage = {
    id: uid('msg'),
    roomId: `group_${group.id}`,
    senderId: 'system',
    senderName: 'Tontine+ Système',
    senderRole: 'SUPER_ADMIN',
    type: 'SYSTEM',
    content: `Main du Tour ${round.roundNumber} (${round.collectedAmount.toLocaleString()} ${round.currency}) distribuée à ${round.beneficiaryName} via ${provider.label} (${payoutTxId}).`,
    reactions: { '🎉': [user.id], '❤️': [round.beneficiaryUserId] },
    readBy: [user.id],
    isPinned: false,
    isDeleted: false,
    createdAt: new Date().toISOString(),
  };
  chatMessages.push(sysMsg);
  broadcastToRoom(`group_${group.id}`, { type: 'chat:message', payload: sysMsg });
  broadcastToRoom(`group_${group.id}`, { type: 'round:updated', payload: round });

  addNotification(
    round.beneficiaryUserId,
    'Vous avez reçu votre main !',
    `${round.collectedAmount.toLocaleString()} ${round.currency} transférés sur ${round.beneficiaryPhone} (${payoutTxId}).`,
    'SMS',
    'PAYMENT'
  );

  res.json({ round, apiMode: payoutRes.mode });
});

// ============================================================================
// MODULE 5 — REAL-TIME CHAT (GROUP + 1-TO-1 DM + POLLS + DELAY REQUESTS)
// ============================================================================

app.get('/api/chat/rooms', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.json({ groupRooms: [], dmContacts: [], onlineUserIds: [] });
    return;
  }

  const visibleGroups =
    user.role === 'SUPER_ADMIN' ? groups : groups.filter((g) => canViewGroup(user, g.id));

  const groupRooms = visibleGroups.map((g) => {
    const roomId = `group_${g.id}`;
    const msgs = chatMessages.filter((m) => m.roomId === roomId && !m.isDeleted);
    return {
      roomId,
      groupId: g.id,
      name: g.name,
      zone: g.zone,
      chatClosed: g.chatClosed,
      lastMessage: msgs[msgs.length - 1] || null,
      unreadCount: msgs.filter((m) => !m.readBy.includes(user.id)).length,
    };
  });

  const dmContacts = users
    .filter((u) => u.id !== user.id && u.role !== 'GUEST')
    .map((u) => {
      const roomId = getDmRoomId(user.id, u.id);
      const msgs = chatMessages.filter((m) => m.roomId === roomId && !m.isDeleted);
      return {
        roomId,
        peer: sanitizeUser(u),
        lastMessage: msgs[msgs.length - 1] || null,
        unreadCount: msgs.filter((m) => !m.readBy.includes(user.id)).length,
        isBlocked: blockedDmPairs.has(`${user.id}:${u.id}`),
      };
    });

  res.json({ groupRooms, dmContacts, onlineUserIds: getOnlineUserIds() });
});

app.get('/api/chat/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const roomId = String(req.query.roomId || '');
  const search = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);

  if (roomId.startsWith('group_')) {
    const groupId = roomId.slice(6);
    if (!canViewGroup(user, groupId)) {
      res.status(403).json({ error: 'Accès refusé à ce salon de groupe' });
      return;
    }
  } else if (roomId.startsWith('dm_')) {
    const parts = roomId.split('_');
    if (user.role !== 'SUPER_ADMIN' && !parts.includes(user.id)) {
      res.status(403).json({ error: 'Accès refusé à cette conversation privée' });
      return;
    }
  } else {
    res.status(400).json({ error: 'roomId invalide' });
    return;
  }

  let list = chatMessages.filter((m) => m.roomId === roomId);
  list.forEach((m) => {
    if (!m.readBy.includes(user.id)) m.readBy.push(user.id);
  });
  if (search) {
    list = list.filter((m) => m.content.toLowerCase().includes(search) || m.senderName.toLowerCase().includes(search));
  }
  const totalCount = list.length;
  const end = Math.max(0, totalCount - offset);
  const start = Math.max(0, end - limit);
  const page = list.slice(start, end);
  res.json({
    messages: page,
    hasMore: start > 0,
    totalCount,
  });
});

app.post('/api/chat/messages/:id/report', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const msg = chatMessages.find((m) => m.id === req.params.id);
  if (!msg) {
    res.status(404).json({ error: 'Message introuvable' });
    return;
  }
  const { reason } = req.body as { reason?: string };
  if (!msg.reportedBy) msg.reportedBy = [];
  if (!msg.reportedBy.includes(user.id)) msg.reportedBy.push(user.id);
  addSecurityLog(
    'CHAT_MESSAGE_REPORTED',
    'WARNING',
    `Message ${msg.id} (${msg.senderName}) signalé par ${user.fullName} : ${reason || 'Contenu inapproprié'}`,
    req,
    user
  );
  res.json({ reported: true, message: msg });
});

app.delete('/api/chat/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const roomId = String(req.params.roomId || '');
  if (!roomId.startsWith('dm_')) {
    res.status(403).json({ error: 'Seules les conversations privées peuvent être effacées' });
    return;
  }
  const parts = roomId.split('_');
  if (user.role !== 'SUPER_ADMIN' && !parts.includes(user.id)) {
    res.status(403).json({ error: 'Accès refusé' });
    return;
  }
  let cleared = 0;
  for (let i = chatMessages.length - 1; i >= 0; i--) {
    if (chatMessages[i].roomId === roomId) {
      chatMessages.splice(i, 1);
      cleared += 1;
    }
  }
  res.json({ cleared });
});

app.post('/api/chat/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.role === 'GUEST') {
    res.status(403).json({ error: 'Invité non autorisé à envoyer des messages' });
    return;
  }
  const {
    roomId,
    type,
    content,
    replyToId,
    attachmentUrl,
    attachmentName,
    voiceDurationSec,
    pollQuestion,
    pollOptions,
    delayDays,
    delayRoundId,
  } = req.body as {
    roomId?: string;
    type?: ChatMessage['type'];
    content?: string;
    replyToId?: string;
    attachmentUrl?: string;
    attachmentName?: string;
    voiceDurationSec?: number;
    pollQuestion?: string;
    pollOptions?: string[];
    delayDays?: number;
    delayRoundId?: string;
  };

  if (!roomId || (!content && !attachmentUrl && !pollQuestion)) {
    res.status(400).json({ error: 'Salon et contenu requis' });
    return;
  }

  if (roomId.startsWith('group_')) {
    const groupId = roomId.slice(6);
    const group = groups.find((g) => g.id === groupId);
    if (!group || !canViewGroup(user, groupId)) {
      res.status(403).json({ error: 'Accès refusé' });
      return;
    }
    const member = getUserGroupMembership(user.id, groupId);
    if (member?.chatBanned) {
      res.status(403).json({ error: 'Vous avez été banni de ce salon par le Président' });
      return;
    }
    if (group.chatClosed && !isGroupPresidentOrAdmin(user, group)) {
      res.status(403).json({ error: 'Le salon est actuellement fermé par le Président' });
      return;
    }
  } else if (roomId.startsWith('dm_')) {
    const [, u1, u2] = roomId.split('_');
    const peerId = u1 === user.id ? u2 : u1;
    if (blockedDmPairs.has(`${peerId}:${user.id}`)) {
      res.status(403).json({ error: 'Cet utilisateur a bloqué vos messages privés' });
      return;
    }
  }

  const replyTarget = replyToId ? chatMessages.find((m) => m.id === replyToId) : undefined;

  const newMsg: ChatMessage = {
    id: uid('msg'),
    roomId,
    senderId: user.id,
    senderName: user.fullName,
    senderRole: user.role,
    senderAvatar: user.avatarUrl,
    type: type || 'TEXT',
    content: content || pollQuestion || attachmentName || '',
    replyToId: replyTarget?.id,
    replyToPreview: replyTarget ? `${replyTarget.senderName}: ${replyTarget.content.slice(0, 60)}` : undefined,
    attachmentUrl,
    attachmentName,
    voiceDurationSec,
    pollQuestion,
    pollOptions: pollOptions?.map((opt) => ({ id: uid('opt'), text: opt, voterIds: [] })),
    delayRequestStatus: type === 'DELAY_REQUEST' ? 'PENDING' : undefined,
    delayDays: type === 'DELAY_REQUEST' ? delayDays || 2 : undefined,
    delayRoundId,
    reactions: {},
    readBy: [user.id],
    isPinned: false,
    isDeleted: false,
    encryptedKeyId: roomId.startsWith('dm_') ? `AES256-${roomId.slice(-8).toUpperCase()}` : undefined,
    createdAt: new Date().toISOString(),
  };

  chatMessages.push(newMsg);
  broadcastToRoom(roomId, { type: 'chat:message', payload: newMsg });

  if (roomId.startsWith('dm_')) {
    const [, u1, u2] = roomId.split('_');
    const peerId = u1 === user.id ? u2 : u1;
    addNotification(peerId, `Nouveau message de ${user.fullName}`, newMsg.content.slice(0, 80), 'PUSH', 'CHAT');
  }

  res.status(201).json({ message: newMsg });
});

app.post('/api/chat/messages/:id/react', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const msg = chatMessages.find((m) => m.id === req.params.id);
  if (!msg) {
    res.status(404).json({ error: 'Message introuvable' });
    return;
  }
  const { emoji } = req.body as { emoji?: string };
  if (!emoji) {
    res.status(400).json({ error: 'Emoji requis' });
    return;
  }
  if (!msg.reactions[emoji]) msg.reactions[emoji] = [];
  if (msg.reactions[emoji].includes(user.id)) {
    msg.reactions[emoji] = msg.reactions[emoji].filter((id) => id !== user.id);
  } else {
    msg.reactions[emoji].push(user.id);
  }
  broadcastToRoom(msg.roomId, { type: 'chat:message_updated', payload: msg });
  res.json({ message: msg });
});

app.post('/api/chat/messages/:id/poll-vote', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const msg = chatMessages.find((m) => m.id === req.params.id);
  if (!msg || !msg.pollOptions) {
    res.status(404).json({ error: 'Sondage introuvable' });
    return;
  }
  const { optionId } = req.body as { optionId?: string };
  msg.pollOptions.forEach((opt) => {
    opt.voterIds = opt.voterIds.filter((id) => id !== user.id);
    if (opt.id === optionId) opt.voterIds.push(user.id);
  });
  broadcastToRoom(msg.roomId, { type: 'chat:message_updated', payload: msg });
  res.json({ message: msg });
});

app.post('/api/chat/messages/:id/delay-decision', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const msg = chatMessages.find((m) => m.id === req.params.id);
  if (!msg || msg.type !== 'DELAY_REQUEST') {
    res.status(404).json({ error: 'Demande de délai introuvable' });
    return;
  }
  if (!['SUPER_ADMIN', 'PRESIDENT', 'TREASURER'].includes(user.role)) {
    res.status(403).json({ error: 'Seul le Président ou Trésorier peut valider un délai' });
    return;
  }
  const { status } = req.body as { status: 'APPROVED' | 'REJECTED' };
  msg.delayRequestStatus = status;
  broadcastToRoom(msg.roomId, { type: 'chat:message_updated', payload: msg });
  addNotification(
    msg.senderId,
    `Demande de délai ${status === 'APPROVED' ? 'approuvée' : 'refusée'}`,
    `${user.fullName} a ${status === 'APPROVED' ? 'accordé' : 'refusé'} votre délai de ${msg.delayDays} jours.`,
    'PUSH',
    'ROUND'
  );
  res.json({ message: msg });
});

app.post('/api/chat/messages/:id/pin', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const msg = chatMessages.find((m) => m.id === req.params.id);
  if (!msg) {
    res.status(404).json({ error: 'Message introuvable' });
    return;
  }
  if (msg.roomId.startsWith('group_')) {
    const group = groups.find((g) => g.id === msg.roomId.slice(6));
    if (!group || !isGroupPresidentOrAdmin(user, group)) {
      res.status(403).json({ error: 'Seul le Président peut épingler un message' });
      return;
    }
  }
  msg.isPinned = !msg.isPinned;
  broadcastToRoom(msg.roomId, { type: 'chat:message_updated', payload: msg });
  res.json({ message: msg });
});

app.delete('/api/chat/messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const msg = chatMessages.find((m) => m.id === req.params.id);
  if (!msg) {
    res.status(404).json({ error: 'Message introuvable' });
    return;
  }
  const isMod = msg.roomId.startsWith('group_')
    ? Boolean(groups.find((g) => g.id === msg.roomId.slice(6) && isGroupPresidentOrAdmin(user, g)))
    : user.role === 'SUPER_ADMIN';
  if (msg.senderId !== user.id && !isMod) {
    res.status(403).json({ error: 'Vous ne pouvez supprimer que vos propres messages' });
    return;
  }
  msg.isDeleted = true;
  msg.content = 'Message supprimé';
  broadcastToRoom(msg.roomId, { type: 'chat:message_updated', payload: msg });
  res.json({ message: msg });
});

app.post('/api/chat/moderate', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { groupId, targetUserId, action } = req.body as {
    groupId?: string;
    targetUserId?: string;
    action?: 'BAN_USER' | 'UNBAN_USER' | 'TOGGLE_CHAT_LOCK' | 'BLOCK_DM';
  };

  if (action === 'BLOCK_DM' && targetUserId) {
    const key = `${user.id}:${targetUserId}`;
    if (blockedDmPairs.has(key)) blockedDmPairs.delete(key);
    else blockedDmPairs.add(key);
    res.json({ blocked: blockedDmPairs.has(key) });
    return;
  }

  if (!groupId) {
    res.status(400).json({ error: 'groupId requis' });
    return;
  }
  const group = groups.find((g) => g.id === groupId);
  if (!group || !isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Modération réservée au Président' });
    return;
  }

  if (action === 'TOGGLE_CHAT_LOCK') {
    group.chatClosed = !group.chatClosed;
    broadcastToRoom(`group_${groupId}`, { type: 'group:updated', payload: group });
    res.json({ group });
    return;
  }

  if (targetUserId && (action === 'BAN_USER' || action === 'UNBAN_USER')) {
    const member = groupMembers.find((m) => m.groupId === groupId && m.userId === targetUserId);
    if (member) {
      member.chatBanned = action === 'BAN_USER';
      res.json({ member });
      return;
    }
  }
  res.status(400).json({ error: 'Action invalide' });
});

// ============================================================================
// NOTIFICATIONS & SUPER ADMIN CONSOLE
// ============================================================================

app.get('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
  const list = notifications.filter((n) => n.userId === req.user!.id);
  res.json({ notifications: list });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
  notifications.filter((n) => n.userId === req.user!.id).forEach((n) => (n.isRead = true));
  res.json({ ok: true });
});

app.get('/api/admin/contact', requireAuth, (_req, res) => {
  res.json({ adminContact });
});

app.patch('/api/admin/contact', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const { adminPhone, whatsappNumber, whatsappConditionsText, receivePaymentAlerts } = req.body as {
    adminPhone?: string;
    whatsappNumber?: string;
    whatsappConditionsText?: string;
    receivePaymentAlerts?: boolean;
  };

  if (adminPhone !== undefined) {
    if (!isValidE164(adminPhone)) {
      res.status(400).json({ error: 'Numéro téléphone Admin E.164 invalide (ex: +243815988527)' });
      return;
    }
    adminContact.adminPhone = adminPhone.trim();
    const superAdmin = users.find((u) => u.id === 'usr_thierry_admin');
    if (superAdmin) superAdmin.phone = adminContact.adminPhone;
  }

  if (whatsappNumber !== undefined) {
    if (!isValidE164(whatsappNumber)) {
      res.status(400).json({ error: 'Numéro WhatsApp Admin E.164 invalide (ex: +243815988527)' });
      return;
    }
    adminContact.whatsappNumber = whatsappNumber.trim();
  }

  if (whatsappConditionsText !== undefined) {
    const cleaned = whatsappConditionsText.trim();
    if (!cleaned) {
      res.status(400).json({ error: 'Le message des conditions WhatsApp ne peut pas être vide' });
      return;
    }
    adminContact.whatsappConditionsText = cleaned.slice(0, 600);
  }

  if (typeof receivePaymentAlerts === 'boolean') {
    adminContact.receivePaymentAlerts = receivePaymentAlerts;
  }

  adminContact.updatedAt = new Date().toISOString();
  adminContact.updatedBy = req.user!.fullName;
  addSecurityLog(
    'ADMIN_CONTACT_UPDATED',
    'INFO',
    `Téléphone Admin=${adminContact.adminPhone}, WhatsApp=${adminContact.whatsappNumber}`,
    req,
    req.user
  );
  for (const client of wsClients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify({ type: 'admin_contact:updated', payload: adminContact }));
    }
  }
  res.json({ adminContact });
});

// ============================================================================
// SAAS PLANS, SUBSCRIPTIONS & ADMIN FULL ACCESS CONSOLE
// ============================================================================

app.get('/api/saas/plans', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const visibleSubs =
    user.role === 'SUPER_ADMIN'
      ? saasSubscriptions
      : saasSubscriptions.filter((s) => canViewGroup(user, s.groupId));
  res.json({
    plans: SAAS_PLANS,
    subscriptions: visibleSubs,
  });
});

app.post('/api/saas/subscribe', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { groupId, planId, method, phone, pin } = req.body as {
    groupId?: string;
    planId?: SaasPlanId;
    method?: PaymentMethod;
    phone?: string;
    pin?: string;
  };
  if (!groupId || !planId) {
    res.status(400).json({ error: 'Groupe et forfait SaaS requis' });
    return;
  }
  const group = groups.find((g) => g.id === groupId);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  if (!isGroupPresidentOrAdmin(user, group)) {
    res.status(403).json({ error: 'Seul le Président ou Super Admin peut gérer l’abonnement SaaS' });
    return;
  }
  const plan = getPlanById(planId);
  if (user.role !== 'SUPER_ADMIN' && plan.monthlyPriceUsd > 0) {
    if (!pin || !verifySecret(pin, user.pinHash)) {
      res.status(403).json({ error: 'Code PIN requis pour confirmer le paiement SaaS' });
      return;
    }
  }

  let txId = `SAAS-${plan.id}-${Date.now().toString().slice(-6)}`;
  const provider = resolveBestProviderRoute(method || 'AIRTEL_DIRECT');
  if (plan.monthlyPriceUsd > 0 && provider.id !== 'CASH' && provider.id !== 'MOBILE_MANUAL') {
    const targetPhone = (phone || user.phone).trim();
    if (!isValidE164(targetPhone)) {
      res.status(400).json({ error: 'Numéro Mobile Money E.164 invalide' });
      return;
    }
    const appOrigin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const meta = OPERATOR_CATALOG[provider.id];
    const payRes = await executeOperatorCollection(provider.id, {
      reference: txId,
      phone: targetPhone,
      amount: plan.monthlyPriceUsd,
      currency: 'USD',
      description: `Abonnement SaaS ${plan.name} - ${group.name}`,
      callbackUrl: `${appOrigin}${meta?.webhookPath || '/api/webhooks/operator/generic'}`,
      returnUrl: appOrigin,
      environment: provider.environment,
    });
    txId = payRes.providerTxId;
    providerLogs.unshift({
      id: uid('log'),
      provider: provider.id,
      action: 'COLLECTION',
      mode: payRes.mode,
      endpoint: payRes.endpoint,
      statusCode: payRes.statusCode,
      txId,
      message: `Abonnement SaaS ${plan.name} (${plan.monthlyPriceUsd} USD) pour ${group.name}`,
      timestamp: new Date().toISOString(),
    });
  }

  group.planId = plan.id;
  group.subscriptionStatus = 'ACTIVE';
  if (group.maxMembers < plan.maxMembersPerGroup && plan.id !== 'STARTER') {
    group.maxMembers = Math.max(group.maxMembers, Math.min(25, plan.maxMembersPerGroup));
  }

  let sub = saasSubscriptions.find((s) => s.groupId === group.id);
  const renewsAt = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  if (!sub) {
    sub = {
      id: uid('sub'),
      groupId: group.id,
      groupName: group.name,
      ownerUserId: group.presidentId,
      ownerName: users.find((u) => u.id === group.presidentId)?.fullName || user.fullName,
      planId: plan.id,
      status: 'ACTIVE',
      monthlyFeeUsd: plan.monthlyPriceUsd,
      startedAt: new Date().toISOString(),
      renewsAt,
      lastPaymentMethod: provider.id,
      lastTxId: txId,
    };
    saasSubscriptions.unshift(sub);
  } else {
    sub.planId = plan.id;
    sub.status = 'ACTIVE';
    sub.monthlyFeeUsd = plan.monthlyPriceUsd;
    sub.renewsAt = renewsAt;
    sub.lastPaymentMethod = provider.id;
    sub.lastTxId = txId;
  }

  if (plan.monthlyPriceUsd > 0) {
    addNotification(
      'usr_thierry_admin',
      `Revenu SaaS +${plan.monthlyPriceUsd} USD`,
      `${group.name} a activé le forfait ${plan.name} (Réf ${txId}).`,
      'PUSH',
      'PAYMENT'
    );
  }
  addSecurityLog('SAAS_SUBSCRIPTION_UPDATED', 'INFO', `${group.name} -> ${plan.id} (${txId})`, req, user);
  broadcastToRoom(`group_${group.id}`, { type: 'group:updated', payload: group });
  res.json({ subscription: sub, group });
});

app.patch('/api/admin/saas/subscriptions/:groupId', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const group = groups.find((g) => g.id === req.params.groupId);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  const { planId, status, extendDays } = req.body as {
    planId?: SaasPlanId;
    status?: SaasSubscriptionStatus;
    extendDays?: number;
  };
  let sub = saasSubscriptions.find((s) => s.groupId === group.id);
  const chosenPlan = getPlanById(planId || group.planId);
  if (!sub) {
    sub = {
      id: uid('sub'),
      groupId: group.id,
      groupName: group.name,
      ownerUserId: group.presidentId,
      ownerName: users.find((u) => u.id === group.presidentId)?.fullName || 'Comité',
      planId: chosenPlan.id,
      status: status || 'ACTIVE',
      monthlyFeeUsd: chosenPlan.monthlyPriceUsd,
      startedAt: new Date().toISOString(),
      renewsAt: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    };
    saasSubscriptions.unshift(sub);
  }
  if (planId) {
    sub.planId = chosenPlan.id;
    sub.monthlyFeeUsd = chosenPlan.monthlyPriceUsd;
    group.planId = chosenPlan.id;
  }
  if (status) {
    sub.status = status;
    group.subscriptionStatus = status;
  }
  if (extendDays && extendDays > 0) {
    const baseMs = Math.max(Date.now(), new Date(sub.renewsAt).getTime() || Date.now());
    sub.renewsAt = new Date(baseMs + extendDays * 86400000).toISOString().slice(0, 10);
  }
  addSecurityLog('ADMIN_SAAS_UPDATE', 'INFO', `SaaS ${group.name}: plan=${sub.planId}, status=${sub.status}`, req, req.user);
  broadcastToRoom(`group_${group.id}`, { type: 'group:updated', payload: group });
  res.json({ subscription: sub, group, saasRevenue: computeSaasRevenueSummary() });
});

app.get('/api/admin/overview', requireAuth, requireRole(['SUPER_ADMIN']), (_req, res) => {
  res.json({
    users: users.map(sanitizeUser),
    groups,
    members: groupMembers,
    rounds,
    transactions,
    sessions,
    saasPlans: SAAS_PLANS,
    saasSubscriptions,
    saasRevenue: computeSaasRevenueSummary(),
    securityLogs,
    providerLogs,
    providers: providerConfigs.map(enrichProvider),
    rates: exchangeRates,
    adminContact,
  });
});

app.get('/api/admin/users/:id/dossier', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const target = users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Compte utilisateur introuvable' });
    return;
  }
  const memberships = groupMembers
    .filter((m) => m.userId === target.id)
    .map((m) => {
      const g = groups.find((grp) => grp.id === m.groupId);
      return {
        ...m,
        groupName: g?.name || 'Groupe supprimé',
        groupZone: g?.zone || '',
        groupCurrency: g?.currency || 'USD',
        groupStatus: g?.status || 'ARCHIVED',
      };
    });
  res.json({
    user: sanitizeUser(target),
    memberships,
    transactions: transactions.filter((t) => t.userId === target.id),
    sessions: sessions.filter((s) => s.userId === target.id),
    notifications: notifications.filter((n) => n.userId === target.id).slice(0, 20),
    securityLogs: securityLogs
      .filter((l) => l.userId === target.id || l.userEmail === target.email)
      .slice(0, 25),
  });
});

app.patch('/api/admin/users/:id', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const target = users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Utilisateur introuvable' });
    return;
  }
  const { role, zone, phone, isVerified, twoFactorEnabled, trustScore, unlockAccount, newPin } = req.body as {
    role?: UserRole;
    zone?: string;
    phone?: string;
    isVerified?: boolean;
    twoFactorEnabled?: boolean;
    trustScore?: number;
    unlockAccount?: boolean;
    newPin?: string;
  };

  if (role) {
    if (target.email === 'mlishomsambyathierry@gmail.com' && role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'Le rôle du Super Admin principal ne peut pas être rétrogradé' });
      return;
    }
    target.role = role;
  }
  if (zone !== undefined && zone.trim()) target.zone = zone.trim();
  if (phone !== undefined) {
    if (!isValidE164(phone)) {
      res.status(400).json({ error: 'Numéro E.164 invalide' });
      return;
    }
    target.phone = phone.trim();
    groupMembers.filter((m) => m.userId === target.id).forEach((m) => (m.phone = target.phone));
  }
  if (typeof isVerified === 'boolean') target.isVerified = isVerified;
  if (typeof twoFactorEnabled === 'boolean') target.twoFactorEnabled = twoFactorEnabled;
  if (typeof trustScore === 'number' && trustScore >= 0 && trustScore <= 100) {
    target.trustScore = Math.round(trustScore);
    groupMembers.filter((m) => m.userId === target.id).forEach((m) => (m.trustScore = target.trustScore));
  }
  if (unlockAccount) {
    target.failedAttempts = 0;
    target.lockedUntil = undefined;
  }
  if (newPin !== undefined) {
    if (!/^\d{4}$/.test(newPin)) {
      res.status(400).json({ error: 'Le nouveau PIN doit contenir exactement 4 chiffres' });
      return;
    }
    target.pinHash = hashSecret(newPin);
  }

  addSecurityLog('ADMIN_USER_UPDATED', 'WARNING', `Profil/Comité mis à jour pour ${target.email} (${target.role})`, req, req.user);
  res.json({ user: sanitizeUser(target) });
});

app.patch('/api/admin/groups/:id/committee', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) {
    res.status(404).json({ error: 'Groupe introuvable' });
    return;
  }
  const { userId, groupRole, status } = req.body as {
    userId?: string;
    groupRole?: 'PRESIDENT' | 'TREASURER' | 'MEMBER';
    status?: 'APPROVED' | 'PENDING' | 'REJECTED';
  };
  if (!userId) {
    res.status(400).json({ error: 'userId requis' });
    return;
  }
  const u = users.find((x) => x.id === userId);
  if (!u) {
    res.status(404).json({ error: 'Utilisateur introuvable' });
    return;
  }

  let gm = groupMembers.find((m) => m.groupId === group.id && m.userId === userId);
  if (!gm) {
    gm = {
      id: uid('gm'),
      groupId: group.id,
      userId: u.id,
      fullName: u.fullName,
      phone: u.phone,
      avatarUrl: u.avatarUrl,
      groupRole: groupRole || 'MEMBER',
      status: status || 'APPROVED',
      queuePosition: groupMembers.filter((m) => m.groupId === group.id && m.status === 'APPROVED').length + 1,
      auctionBidAmount: 0,
      trustScore: u.trustScore,
      totalContributedUsd: 0,
      totalReceivedUsd: 0,
      hasReceivedMain: false,
      chatBanned: false,
      joinedAt: new Date().toISOString(),
    };
    groupMembers.push(gm);
  } else {
    if (groupRole) gm.groupRole = groupRole;
    if (status) gm.status = status;
  }

  if (groupRole === 'PRESIDENT') {
    groupMembers
      .filter((m) => m.groupId === group.id && m.userId !== userId && m.groupRole === 'PRESIDENT')
      .forEach((m) => (m.groupRole = 'MEMBER'));
    group.presidentId = userId;
    if (u.role === 'MEMBER') u.role = 'PRESIDENT';
  } else if (groupRole === 'TREASURER') {
    groupMembers
      .filter((m) => m.groupId === group.id && m.userId !== userId && m.groupRole === 'TREASURER')
      .forEach((m) => (m.groupRole = 'MEMBER'));
    group.treasurerId = userId;
    if (u.role === 'MEMBER') u.role = 'TREASURER';
  }

  addSecurityLog('ADMIN_COMMITTEE_ASSIGN', 'WARNING', `${group.name} : ${u.fullName} -> ${gm.groupRole} (${gm.status})`, req, req.user);
  broadcastToRoom(`group_${group.id}`, { type: 'group:updated', payload: group });
  res.json({ group, member: gm });
});

app.delete('/api/admin/sessions/:sessionId', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const idx = sessions.findIndex((s) => s.id === req.params.sessionId);
  if (idx === -1) {
    res.status(404).json({ error: 'Session introuvable' });
    return;
  }
  const removed = sessions.splice(idx, 1)[0];
  for (let i = refreshTokens.length - 1; i >= 0; i--) {
    if (refreshTokens[i].sessionId === removed.id) refreshTokens.splice(i, 1);
  }
  addSecurityLog('ADMIN_SESSION_REVOKED', 'WARNING', `Session révoquée pour userId=${removed.userId}`, req, req.user);
  res.json({ ok: true });
});

app.post('/api/admin/impersonate/exit', requireAuth, (req: AuthedRequest, res: Response) => {
  if (!req.impersonatedBy) {
    res.status(400).json({ error: 'Aucune session d’accès support Admin active' });
    return;
  }
  const adminUser = users.find((u) => u.id === req.impersonatedBy && u.role === 'SUPER_ADMIN' && !u.isSuspended);
  if (!adminUser) {
    res.status(403).json({ error: 'Compte Super Admin introuvable ou inactif' });
    return;
  }
  const sessionId = uid('sess');
  sessions.unshift({
    id: sessionId,
    userId: adminUser.id,
    deviceFingerprint: 'web-fp-01',
    deviceLabel: 'Retour Super Admin Tontine+',
    ipAddress: (req.ip || '127.0.0.1').replace('::ffff:', ''),
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });
  const accessToken = signToken({ sub: adminUser.id, sid: sessionId, role: adminUser.role }, ACCESS_TOKEN_TTL_MS);
  const refreshToken = signToken({ sub: adminUser.id, sid: sessionId, type: 'refresh' }, REFRESH_TOKEN_TTL_MS);
  refreshTokens.push({
    token: refreshToken,
    userId: adminUser.id,
    sessionId,
    expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
  });

  addSecurityLog('ADMIN_IMPERSONATE_EXIT', 'INFO', `Super Admin ${adminUser.email} a quitté le compte ${req.user?.email}`, req, adminUser);
  res.json({
    accessToken,
    refreshToken,
    expiresIn: 900,
    user: sanitizeUser(adminUser),
    impersonatedBy: null,
  });
});

app.post('/api/admin/impersonate/:userId', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const adminUser = req.user!;
  const target = users.find((u) => u.id === req.params.userId);
  if (!target) {
    res.status(404).json({ error: 'Compte cible introuvable' });
    return;
  }
  if (target.id === adminUser.id) {
    res.status(400).json({ error: 'Vous êtes déjà connecté sur ce compte Super Admin' });
    return;
  }
  const sessionId = uid('sess');
  sessions.unshift({
    id: sessionId,
    userId: target.id,
    deviceFingerprint: 'admin-support-access',
    deviceLabel: `Accès Support Admin (${adminUser.fullName})`,
    ipAddress: (req.ip || '127.0.0.1').replace('::ffff:', ''),
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });

  const accessToken = signToken(
    { sub: target.id, sid: sessionId, role: target.role, impersonatedBy: adminUser.id },
    ACCESS_TOKEN_TTL_MS
  );
  const refreshToken = signToken(
    { sub: target.id, sid: sessionId, type: 'refresh', impersonatedBy: adminUser.id },
    REFRESH_TOKEN_TTL_MS
  );
  refreshTokens.push({
    token: refreshToken,
    userId: target.id,
    sessionId,
    impersonatedBy: adminUser.id,
    expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
  });

  addSecurityLog('ADMIN_IMPERSONATE_START', 'CRITICAL', `Super Admin ${adminUser.email} a ouvert l’accès au compte ${target.email} (${target.role})`, req, adminUser);
  res.json({
    accessToken,
    refreshToken,
    expiresIn: 900,
    user: sanitizeUser(target),
    impersonatedBy: sanitizeUser(adminUser),
  });
});

app.patch('/api/admin/users/:id/suspend', requireAuth, requireRole(['SUPER_ADMIN']), (req: AuthedRequest, res: Response) => {
  const target = users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Utilisateur introuvable' });
    return;
  }
  if (target.email === 'mlishomsambyathierry@gmail.com') {
    res.status(403).json({ error: 'Le compte Super Admin principal ne peut jamais être suspendu ou supprimé' });
    return;
  }
  target.isSuspended = !target.isSuspended;
  addSecurityLog('USER_SUSPEND_TOGGLE', 'CRITICAL', `${target.email} -> suspended=${target.isSuspended}`, req, req.user);
  res.json({ user: sanitizeUser(target) });
});

app.get('/api/admin/flutter-bundle', requireAuth, requireRole(['SUPER_ADMIN']), (_req: AuthedRequest, res: Response) => {
  const safeRead = (relPath: string) => {
    const full = path.resolve(process.cwd(), relPath);
    if (!fs.existsSync(full)) return '';
    return fs.readFileSync(full, 'utf8');
  };
  res.json({
    files: [
      { path: 'lib/main.dart', content: safeRead('lib/main.dart') },
      { path: 'lib/app/core.dart', content: safeRead('lib/app/core.dart') },
      { path: 'lib/app/ui.dart', content: safeRead('lib/app/ui.dart') },
      { path: 'database/schema.sql', content: safeRead('database/schema.sql') },
    ],
  });
});

// ============================================================================
// BOOTSTRAP HTTP + WEBSOCKET + VITE SERVER ON PORT 3000
// ============================================================================

async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    const token = url.searchParams.get('token') || '';
    const decoded = verifyToken<{ sub: string; impersonatedBy?: string }>(token);
    const user = decoded ? users.find((u) => u.id === decoded.sub) : undefined;

    if (!user || (user.isSuspended && !decoded?.impersonatedBy)) {
      ws.close(1008, 'Unauthorized');
      return;
    }

    const client: WsClient = {
      ws,
      userId: user.id,
      fullName: user.fullName,
      rooms: new Set([`user_${user.id}`]),
    };

    // Auto-join approved group rooms
    const memberGroupIds =
      user.role === 'SUPER_ADMIN'
        ? groups.map((g) => g.id)
        : groupMembers.filter((m) => m.userId === user.id && m.status === 'APPROVED').map((m) => m.groupId);
    memberGroupIds.forEach((gid) => client.rooms.add(`group_${gid}`));

    wsClients.add(client);
    broadcastPresence();

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as {
          type: string;
          roomId?: string;
        };
        if (parsed.type === 'room:join' && parsed.roomId) {
          if (parsed.roomId.startsWith('group_') && !canViewGroup(user, parsed.roomId.slice(6))) return;
          if (parsed.roomId.startsWith('dm_') && !parsed.roomId.includes(user.id) && user.role !== 'SUPER_ADMIN') return;
          client.rooms.add(parsed.roomId);
        } else if (parsed.type === 'typing:start' && parsed.roomId) {
          broadcastToRoom(parsed.roomId, {
            type: 'typing:update',
            payload: { userId: user.id, fullName: user.fullName, isTyping: true },
          });
        } else if (parsed.type === 'typing:stop' && parsed.roomId) {
          broadcastToRoom(parsed.roomId, {
            type: 'typing:update',
            payload: { userId: user.id, fullName: user.fullName, isTyping: false },
          });
        }
      } catch {
        // Ignore malformed socket frames
      }
    });

    ws.on('close', () => {
      wsClients.delete(client);
      broadcastPresence();
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Tontine+ full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

// Guard against unused fs import warning if needed
void fs;
startServer();
