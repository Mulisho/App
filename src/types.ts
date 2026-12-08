export type UserRole = 'SUPER_ADMIN' | 'PRESIDENT' | 'TREASURER' | 'MEMBER' | 'GUEST';

export type LanguageCode = 'fr' | 'en' | 'sw' | 'ln';

export type CurrencyCode = 'USD' | 'CDF' | 'RWF' | 'FCFA' | 'XAF';

export type GroupFrequency = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';

export type GroupOrderType = 'FIXED' | 'RANDOM' | 'AUCTION';

export type GroupStatus = 'ACTIVE' | 'PAUSED' | 'ARCHIVED' | 'BLOCKED' | 'COMPLETED';

export type RoundStatus = 'PENDING' | 'ACTIVE' | 'COLLECTED' | 'DISTRIBUTED' | 'OVERDUE';

export type PaymentMethod =
  | 'AIRTEL_DIRECT'
  | 'MTN_DIRECT'
  | 'ORANGE_DIRECT'
  | 'MPESA_DIRECT'
  | 'WAVE_DIRECT'
  | 'MOOV_DIRECT'
  | 'MAISHAPAY'
  | 'CINETPAY'
  | 'FLUTTERWAVE'
  | 'MOBILE_MANUAL'
  | 'CASH';

export type PaymentStatus =
  | 'INITIATED'
  | 'PENDING_USSD'
  | 'PAID'
  | 'FAILED'
  | 'REFUNDED'
  | 'PENDING_VALIDATION';

export type PayoutStatus = 'PENDING' | 'IN_PROGRESS' | 'SUCCESS' | 'FAILED';

export interface User {
  id: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  avatarUrl?: string;
  isVerified: boolean;
  twoFactorEnabled: boolean;
  biometricEnabled: boolean;
  trustScore: number;
  zone: string;
  isSuspended?: boolean;
  createdAt: string;
}

export interface UserSession {
  id: string;
  userId: string;
  deviceFingerprint: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
}

export interface ExchangeRate {
  currency: CurrencyCode;
  rateToUsd: number;
  symbol: string;
  updatedAt: string;
  updatedBy: string;
}

export interface GroupMember {
  id: string;
  groupId: string;
  userId: string;
  fullName: string;
  phone: string;
  avatarUrl?: string;
  groupRole: 'PRESIDENT' | 'TREASURER' | 'MEMBER';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'LEFT';
  rejectionReason?: string;
  queuePosition: number;
  auctionBidAmount: number;
  trustScore: number;
  totalContributedUsd: number;
  totalReceivedUsd: number;
  hasReceivedMain: boolean;
  chatBanned: boolean;
  joinedAt: string;
}

export interface TontineGroup {
  id: string;
  name: string;
  description: string;
  zone: string;
  currency: CurrencyCode;
  contributionAmount: number;
  frequency: GroupFrequency;
  startDate: string;
  maxMembers: number;
  orderType: GroupOrderType;
  orderLocked: boolean;
  penaltyPercent: number;
  penaltyGraceDays: number;
  treasurerWithdrawalLimitUsd: number;
  rulesText: string;
  inviteCode: string;
  status: GroupStatus;
  chatClosed: boolean;
  presidentId: string;
  treasurerId: string;
  currentCycleNumber: number;
  planId?: SaasPlanId;
  subscriptionStatus?: SaasSubscriptionStatus;
  avatarUrl?: string;
  createdAt: string;
}

export interface TontineRound {
  id: string;
  groupId: string;
  cycleNumber: number;
  roundNumber: number;
  beneficiaryUserId: string;
  beneficiaryName: string;
  beneficiaryPhone: string;
  beneficiaryAvatar?: string;
  dueDate: string;
  expectedAmount: number;
  collectedAmount: number;
  currency: CurrencyCode;
  status: RoundStatus;
  payoutStatus?: PayoutStatus;
  payoutMethod?: PaymentMethod;
  payoutTxId?: string;
  payoutDate?: string;
  postponeVotes: string[];
  postponeReason?: string;
}

export interface PaymentTransaction {
  id: string;
  idempotencyKey: string;
  groupId: string;
  groupName: string;
  roundId: string;
  roundNumber: number;
  userId: string;
  userName: string;
  userPhone: string;
  amount: number;
  penaltyAmount: number;
  feeAmount: number;
  netAmount: number;
  currency: CurrencyCode;
  method: PaymentMethod;
  operatorName: string;
  providerTxId: string;
  status: PaymentStatus;
  receiptAttachment?: string;
  webhookStatus: string;
  verifiedByUserId?: string;
  refundReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentProviderConfig {
  id: PaymentMethod;
  label: string;
  category: 'DIRECT_OPERATOR' | 'AGGREGATOR' | 'MANUAL';
  countries: string[];
  feePercent: number;
  enabled: boolean;
  environment: 'sandbox' | 'live';
  endpointSummary: string;
  baseUrlSandbox?: string;
  baseUrlLive?: string;
  requiredEnvVars?: string[];
  missingEnvVars?: string[];
  webhookPath?: string;
  hasCredentials: boolean;
  priority: number;
  lastTestResult?: string;
}

export interface ApiProviderLog {
  id: string;
  provider: PaymentMethod;
  action: 'COLLECTION' | 'DISBURSEMENT' | 'VERIFY' | 'WEBHOOK' | 'AUTH_TEST';
  mode: 'LIVE_HTTP' | 'SANDBOX_SIMULATED';
  endpoint: string;
  statusCode: number;
  txId: string;
  message: string;
  timestamp: string;
}

export interface ChatPollOption {
  id: string;
  text: string;
  voterIds: string[];
}

export interface ChatMessage {
  id: string;
  roomId: string; // group_{id} or dm_{u1}_{u2}
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  senderAvatar?: string;
  type: 'TEXT' | 'SYSTEM' | 'VOICE' | 'IMAGE' | 'PDF' | 'STICKER' | 'POLL' | 'DELAY_REQUEST';
  content: string;
  replyToId?: string;
  replyToPreview?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  voiceDurationSec?: number;
  pollQuestion?: string;
  pollOptions?: ChatPollOption[];
  delayRequestStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  delayDays?: number;
  delayRoundId?: string;
  reactions: Record<string, string[]>; // emoji -> userIds
  readBy: string[];
  isPinned: boolean;
  isDeleted: boolean;
  reportedBy?: string[];
  encryptedKeyId?: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  body: string;
  channel: 'PUSH' | 'SMS' | 'WEBSOCKET';
  category: 'PAYMENT' | 'ROUND' | 'CHAT' | 'SECURITY' | 'ALERT';
  isRead: boolean;
  createdAt: string;
}

export interface SecurityLog {
  id: string;
  userId?: string;
  userEmail?: string;
  action: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  ipAddress: string;
  deviceFingerprint: string;
  details: string;
  createdAt: string;
}

export interface OrderChangeVote {
  id: string;
  groupId: string;
  proposedReason: string;
  voterIds: string[];
  requiredVotes: number;
  status: 'OPEN' | 'APPROVED' | 'EXECUTED';
  createdAt: string;
}

export type SaasPlanId = 'STARTER' | 'PRO' | 'ENTERPRISE';

export type SaasSubscriptionStatus = 'ACTIVE' | 'TRIAL' | 'PAST_DUE' | 'SUSPENDED';

export interface SaasPlan {
  id: SaasPlanId;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  maxMembersPerGroup: number;
  maxActiveGroups: number;
  features: string[];
}

export interface SaasSubscription {
  id: string;
  groupId: string;
  groupName: string;
  ownerUserId: string;
  ownerName: string;
  planId: SaasPlanId;
  status: SaasSubscriptionStatus;
  monthlyFeeUsd: number;
  startedAt: string;
  renewsAt: string;
  lastPaymentMethod?: PaymentMethod;
  lastTxId?: string;
}

export interface SaasRevenueSummary {
  mrrUsd: number;
  arrUsd: number;
  activeSubscriptionsCount: number;
  trialCount: number;
  pastDueCount: number;
  suspendedCount: number;
  transactionFeeVolumeUsd: number;
  totalPlatformRevenueUsd: number;
}

export interface AdminUserDossier {
  user: User;
  memberships: Array<
    GroupMember & {
      groupName: string;
      groupZone: string;
      groupCurrency: CurrencyCode;
      groupStatus: GroupStatus;
    }
  >;
  transactions: PaymentTransaction[];
  sessions: UserSession[];
  notifications: AppNotification[];
  securityLogs: SecurityLog[];
}

export interface AdminContactSettings {
  adminName: string;
  adminPhone: string;
  whatsappNumber: string;
  whatsappConditionsText: string;
  receivePaymentAlerts: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface AuthPayload {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
  impersonatedBy?: User | null;
  requires2FA?: boolean;
  tempToken?: string;
  simulatedOtp?: string;
}
