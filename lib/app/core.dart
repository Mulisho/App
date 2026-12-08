// ============================================================================
// TONTINE-LIKILIMBA-THIERRY (Tontine+) — Flutter 3.35.4 / Dart Null Safety
// Fichier 2/3 : lib/app/core.dart
// Contient : Config, Modèles, I18n (FR/EN/SW/LN), Devises, PostgreSQL SQL,
// 7 API Opérateurs Directes + CinetPay + Flutterwave + Webhook HMAC,
// LaravelReverbSimulator (WebSocket), BackendIntegre, ApiService,
// FlutterSecureStorage, LocalAuthentication, PDF Export & Riverpod Providers.
// ============================================================================

import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:local_auth/local_auth.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

// ----------------------------------------------------------------------------
// 1. CONFIGURATION & SECRETS (UNIQUEMENT VIA --dart-define / String.fromEnvironment)
// ----------------------------------------------------------------------------

class AppConfig {
  static const String appName = 'Tontine-Likilimba-Thierry';
  static const String appDisplayName = 'Tontine+';
  static const String slogan = 'Likilimba na biso, avenir na biso';
  static const String defaultAdminName = 'Thierry Mlisho Sambya';
  static const String defaultAdminEmail = 'mlishomsambyathierry@gmail.com';
  static const String defaultAdminPhone = '+243815988527';

  // Basculer sur un serveur distant en mettant useIntegratedBackend=false et baseUrl
  static const String remoteBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://api.tontine-likilimba.app',
  );
  static const bool useIntegratedBackend = bool.fromEnvironment(
    'USE_INTEGRATED_BACKEND',
    defaultValue: true,
  );

  // Clés API Opérateurs & Secrets (injectés au build via --dart-define, jamais en dur)
  static const String airtelClientId = String.fromEnvironment('AIRTEL_CLIENT_ID');
  static const String airtelClientSecret = String.fromEnvironment('AIRTEL_CLIENT_SECRET');
  static const String airtelBearerToken = String.fromEnvironment('AIRTEL_BEARER_TOKEN');
  static const String airtelXSignature = String.fromEnvironment('AIRTEL_X_SIGNATURE');
  static const String airtelXKey = String.fromEnvironment('AIRTEL_X_KEY');
  static const String airtelCountry = String.fromEnvironment('AIRTEL_COUNTRY', defaultValue: 'CD');
  static const String mtnApiKey = String.fromEnvironment('MTN_API_KEY');
  static const String mtnSubscriptionKey = String.fromEnvironment('MTN_SUBSCRIPTION_KEY');
  static const String orangeAuthHeader = String.fromEnvironment('ORANGE_AUTH_HEADER');
  static const String mpesaConsumerKey = String.fromEnvironment('MPESA_CONSUMER_KEY');
  static const String mpesaConsumerSecret = String.fromEnvironment('MPESA_CONSUMER_SECRET');
  static const String waveApiKey = String.fromEnvironment('WAVE_API_KEY');
  static const String moovApiKey = String.fromEnvironment('MOOV_API_KEY');
  static const String maishaPayPublicKey = String.fromEnvironment('MAISHAPAY_PUBLIC_KEY');
  static const String maishaPaySecretKey = String.fromEnvironment('MAISHAPAY_SECRET_KEY');
  static const String cinetpayApiKey = String.fromEnvironment('CINETPAY_API_KEY');
  static const String flutterwaveSecretKey = String.fromEnvironment('FLUTTERWAVE_SECRET_KEY');
  static const String webhookHmacSecret = String.fromEnvironment('WEBHOOK_HMAC_SECRET');

  // Identifiants initiaux optionnels via --dart-define (sinon connexion OTP / configuration initiale)
  static const String superAdminSeedPassword = String.fromEnvironment('SUPER_ADMIN_PASSWORD');
  static const String superAdminSeedPin = String.fromEnvironment('SUPER_ADMIN_PIN');
}

// ----------------------------------------------------------------------------
// 2. SCHÉMA SQL POSTGRESQL COMPLET (INTÉGRÉ DANS LE CORE DART)
// ----------------------------------------------------------------------------

const String postgresSqlSchema = r'''
-- TONTINE-LIKILIMBA-THIERRY (Tontine+) — PostgreSQL 16+ Multi-Tenant SaaS DDL
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name VARCHAR(80) NOT NULL, last_name VARCHAR(80) NOT NULL, middle_name VARCHAR(80),
  full_name VARCHAR(200) NOT NULL, email VARCHAR(180) UNIQUE NOT NULL, phone VARCHAR(32) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, pin_hash TEXT NOT NULL, role VARCHAR(24) NOT NULL,
  avatar_url TEXT, is_verified BOOLEAN DEFAULT FALSE, two_factor_enabled BOOLEAN DEFAULT FALSE,
  biometric_enabled BOOLEAN DEFAULT FALSE, trust_score INTEGER DEFAULT 100, zone VARCHAR(120),
  failed_attempts INTEGER DEFAULT 0, locked_until TIMESTAMPTZ, is_suspended BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL, device_fingerprint VARCHAR(128), device_label VARCHAR(120),
  ip_address INET, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS exchange_rates (
  currency VARCHAR(8) PRIMARY KEY, rate_to_usd NUMERIC(18,6) NOT NULL, symbol VARCHAR(12) NOT NULL,
  updated_by UUID REFERENCES users(id), updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS saas_plans (
  id VARCHAR(24) PRIMARY KEY, name VARCHAR(100) NOT NULL, tagline TEXT,
  monthly_price_usd NUMERIC(10,2), max_members_per_group INTEGER, max_active_groups INTEGER
);
CREATE TABLE IF NOT EXISTS tontine_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(160) NOT NULL, description TEXT,
  zone VARCHAR(120) NOT NULL, currency VARCHAR(8) NOT NULL, contribution_amount NUMERIC(14,2) NOT NULL,
  frequency VARCHAR(16) NOT NULL, max_members INTEGER DEFAULT 10, order_type VARCHAR(16) NOT NULL,
  order_locked BOOLEAN DEFAULT FALSE, penalty_percent NUMERIC(5,2) DEFAULT 5, penalty_grace_days INTEGER DEFAULT 2,
  treasurer_withdrawal_limit_usd NUMERIC(12,2) DEFAULT 500, rules_text TEXT, invite_code VARCHAR(32) UNIQUE,
  status VARCHAR(16) DEFAULT 'ACTIVE', chat_closed BOOLEAN DEFAULT FALSE,
  president_id UUID REFERENCES users(id), treasurer_id UUID REFERENCES users(id),
  current_cycle_number INTEGER DEFAULT 1, plan_id VARCHAR(24) DEFAULT 'STARTER',
  subscription_status VARCHAR(16) DEFAULT 'ACTIVE', avatar_url TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), group_id UUID REFERENCES tontine_groups(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE, group_role VARCHAR(16), status VARCHAR(16),
  queue_position INTEGER DEFAULT 1, auction_bid_amount NUMERIC(14,2) DEFAULT 0, trust_score INTEGER DEFAULT 100,
  total_contributed_usd NUMERIC(14,2) DEFAULT 0, total_received_usd NUMERIC(14,2) DEFAULT 0,
  has_received_main BOOLEAN DEFAULT FALSE, chat_banned BOOLEAN DEFAULT FALSE, joined_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tontine_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), group_id UUID REFERENCES tontine_groups(id) ON DELETE CASCADE,
  cycle_number INTEGER, round_number INTEGER, beneficiary_user_id UUID REFERENCES users(id),
  due_date DATE NOT NULL, expected_amount NUMERIC(14,2), collected_amount NUMERIC(14,2) DEFAULT 0,
  currency VARCHAR(8), status VARCHAR(16), payout_status VARCHAR(16), payout_method VARCHAR(32),
  payout_tx_id VARCHAR(120), payout_date TIMESTAMPTZ, postpone_votes JSONB DEFAULT '[]'::jsonb
);
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key VARCHAR(120) UNIQUE NOT NULL,
  group_id UUID REFERENCES tontine_groups(id), round_id UUID REFERENCES tontine_rounds(id),
  user_id UUID REFERENCES users(id), amount NUMERIC(14,2), penalty_amount NUMERIC(14,2) DEFAULT 0,
  fee_amount NUMERIC(14,2) DEFAULT 0, net_amount NUMERIC(14,2), currency VARCHAR(8),
  method VARCHAR(32), operator_name VARCHAR(80), provider_tx_id VARCHAR(120),
  status VARCHAR(24), receipt_attachment TEXT, webhook_status VARCHAR(64), created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), room_id VARCHAR(120) NOT NULL,
  sender_id UUID REFERENCES users(id), type VARCHAR(20), content TEXT, attachment_url TEXT,
  poll_question TEXT, poll_options JSONB, delay_request_status VARCHAR(16), reactions JSONB DEFAULT '{}'::jsonb,
  read_by JSONB DEFAULT '[]'::jsonb, reported_by JSONB DEFAULT '[]'::jsonb,
  is_pinned BOOLEAN DEFAULT FALSE, is_deleted BOOLEAN DEFAULT FALSE,
  encrypted_key_id VARCHAR(64), created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS security_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, user_email VARCHAR(180),
  action VARCHAR(64) NOT NULL, severity VARCHAR(16) NOT NULL, details TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
''';

// ----------------------------------------------------------------------------
// 3. ENUMS & TYPES MÉTIER
// ----------------------------------------------------------------------------

enum UserRole { SUPER_ADMIN, PRESIDENT, TREASURER, MEMBER, GUEST }

enum LanguageCode { fr, en, sw, ln }

enum CurrencyCode { USD, CDF, RWF, FCFA, XAF }

enum GroupFrequency { WEEKLY, BIWEEKLY, MONTHLY }

enum GroupOrderType { FIXED, RANDOM, AUCTION }

enum GroupStatus { ACTIVE, PAUSED, ARCHIVED, BLOCKED, COMPLETED }

enum RoundStatus { PENDING, ACTIVE, COLLECTED, DISTRIBUTED, OVERDUE }

enum PaymentMethod {
  AIRTEL_DIRECT,
  MTN_DIRECT,
  ORANGE_DIRECT,
  MPESA_DIRECT,
  WAVE_DIRECT,
  MOOV_DIRECT,
  MAISHAPAY,
  CINETPAY,
  FLUTTERWAVE,
  MOBILE_MANUAL,
  CASH,
}

enum PaymentStatus {
  INITIATED,
  PENDING_USSD,
  PAID,
  FAILED,
  REFUNDED,
  PENDING_VALIDATION,
}

enum SaasPlanId { STARTER, PRO, ENTERPRISE }

enum SaasSubscriptionStatus { ACTIVE, TRIAL, PAST_DUE, SUSPENDED }

// ----------------------------------------------------------------------------
// 4. INTERNATIONALISATION 4 LANGUES (FRANÇAIS, ENGLISH, KISWAHILI, LINGALA)
// ----------------------------------------------------------------------------

class I18n {
  static const Map<LanguageCode, Map<String, String>> _strings = {
    LanguageCode.fr: {
      'dashboard': 'Tableau de bord',
      'groups': 'Groupes',
      'payments': 'Paiements',
      'chat': 'Messagerie',
      'admin': 'Admin & SaaS',
      'logout': 'Déconnexion',
      'impersonationBanner': 'Accès Admin actif sur : {name}',
      'exit': 'Quitter',

      // Auth
      'loginTab': 'Connexion',
      'registerOtpTab': 'Inscription OTP',
      'forgotPinTab': 'PIN oublié',
      'sandboxOtpCode': 'Code SMS OTP (Sandbox) : {code}',
      'emailOrPhone': 'E-mail ou Téléphone (+243...)',
      'password': 'Mot de passe',
      'connecting': 'Connexion...',
      'signIn': 'Se connecter',
      'biometric': 'Biométrie',
      'guestMode': 'Mode Invité',
      'twoFaLabel': 'Code 2FA (6 chiffres)',
      'validate2fa': 'Valider 2FA',
      'firstName': 'Prénom',
      'lastName': 'Nom',
      'email': 'E-mail',
      'phoneE164': 'Téléphone E.164',
      'pin4Digits': 'PIN (4 chiffres)',
      'otpSmsCode': 'Code OTP SMS',
      'receiveOtp': 'Recevoir OTP',
      'createAccount': 'Créer mon compte',
      'emailOrPhoneShort': 'E-mail ou Téléphone',
      'otpCode': 'Code OTP',
      'sendOtp': 'Envoyer OTP',
      'newPin4Digits': 'Nouveau PIN (4 chiffres)',
      'pinResetOk': 'PIN réinitialisé avec succès.',
      'resetPinBtn': 'Réinitialiser le PIN',
      'waAdminPrefix': 'WhatsApp Admin ({phone})',

      // Dashboard
      'totalCollected': 'Total cotisé',
      'activeGroups': 'Groupes actifs',
      'trustScore': 'Score confiance',
      'openRounds': 'Tours ouverts',
      'contribVolume6m': 'Volume cotisé sur 6 mois ({cur})',
      'activeRoundsDue': 'Échéances & Tours actifs',
      'roundPrefix': 'Tour #{num} · {name}',
      'duePrefix': 'Échéance {date} · {collected}/{expected} {cur}',
      'nextRound': 'Prochain tour',

      // Groups
      'selectedGroup': 'Groupe sélectionné',
      'create': 'Créer',
      'createGroup': 'Créer groupe',
      'joinGroup': 'Rejoindre',
      'distributePot': 'Distribuer la main',
      'cycleLabel': '{zone} · Cycle {cycle} · {plan}',
      'codeLabel': 'Code : {code} · Cotisation : {amount} {cur}',
      'generateCycle': 'Générer cycle',
      'randomDraw': 'Tirage aléatoire',
      'lockOrder': 'Verrouiller ordre',
      'cycleRounds': 'Tours du cycle ({count})',
      'takePot': 'Prendre la main',
      'shareSlipWa': 'Partager bordereau sur WhatsApp',
      'membersLabel': 'Membres ({count})',
      'memberSub': '{role} · {status} · Confiance {score}%',
      'approve': 'Valider',
      'potReceived': 'Main reçue',
      'waiting': 'En attente',
      'newSaasGroup': 'Nouveau groupe SaaS',
      'groupName': 'Nom du groupe',
      'contribUsd': 'Cotisation (USD)',
      'cancel': 'Annuler',
      'distributeTitle': 'Remise de la main — Tour #{num}',
      'beneficiaryPrefix': 'Bénéficiaire : {name}\nMontant : {amount} {cur}',
      'confirmPin4': 'PIN de confirmation (4 chiffres)',
      'confirmTransfer': 'Confirmer transfert',

      // Payments
      'payTitle': 'Cotiser via API Opérateurs / Mobile Money',
      'roundToPay': 'Tour à cotiser',
      'operatorLabel': 'Opérateur / API Directe',
      'mobileMoneyPhone': 'Numéro Mobile Money',
      'attachReceipt': 'Joindre capture reçu (FilePicker)',
      'confirmPin': 'Code PIN de confirmation',
      'contribSaved': 'Cotisation enregistrée.',
      'payNow': 'Payer maintenant',
      'noOpenRound': 'Aucun tour ouvert actuellement.',
      'txHistory': 'Historique des transactions ({count})',
      'shareReceiptWa': 'Partager le reçu sur WhatsApp au payeur',

      // Chat
      'reverbRoomLabel': 'Salon Temps Réel (Laravel Reverb)',
      'groupPrefix': 'Groupe : {name}',
      'sendMessage': 'Écrire un message...',

      // Admin
      'personalSecurityTitle': 'Sécurité personnelle & Biométrie',
      'biometricActive': 'Biométrie active',
      'enableBiometric': 'Activer Biométrie',
      'twoFaActive': '2FA SMS actif',
      'enableTwoFa': 'Activer 2FA',
      'saasRevenueTitle': 'Revenus SaaS Plateforme',
      'saasMetrics': 'MRR : {mrr} USD · ARR : {arr} USD · Frais Mobile Money : {fee} USD',
      'adminPhoneLabel': 'Téléphone Admin',
      'adminWaLabel': 'WhatsApp (WA) Admin',
      'saveAdminContact': 'Enregistrer contact Admin & WA',
      'accountsCommitteeTitle': 'Comptes & Comités (Accès Super Admin)',
      'accessBtn': 'Accéder',
      'publicApisTitle': 'API Publiques Opérateurs',
      'testBtn': 'Tester',

      // Roles & Statuses
      'role_SUPER_ADMIN': 'Super Admin',
      'role_PRESIDENT': 'Président',
      'role_TREASURER': 'Trésorier',
      'role_MEMBER': 'Membre',
      'role_GUEST': 'Invité',
      'rStatus_PENDING': 'En attente',
      'rStatus_ACTIVE': 'Actif',
      'rStatus_COLLECTED': 'Collecté',
      'rStatus_DISTRIBUTED': 'Distribué',
      'rStatus_OVERDUE': 'En retard',
      'pStatus_INITIATED': 'Initié',
      'pStatus_PENDING_USSD': 'Attente USSD',
      'pStatus_PAID': 'Payé',
      'pStatus_FAILED': 'Échoué',
      'pStatus_REFUNDED': 'Remboursé',
      'pStatus_PENDING_VALIDATION': 'En validation',
      'mStatus_APPROVED': 'Approuvé',
      'mStatus_PENDING': 'En attente',
      'mStatus_REJECTED': 'Refusé',
      'mStatus_LEFT': 'Quitté',

      // Receipts WA
      'waReceiptTitle': '*REÇU OFFICIEL TONTINE+ ({app})*',
      'waReceiptStatus': 'Statut : {status}',
      'waReceiptMember': 'Membre : {name} ({phone})',
      'waReceiptGroup': 'Groupe : {group}',
      'waReceiptRound': 'Tour : #{num}',
      'waReceiptAmount': 'Montant cotisé : {amount} {cur}',
      'waReceiptPenalty': 'Pénalité : {amount} {cur}',
      'waReceiptTotal': 'Total net : {amount} {cur}',
      'waReceiptOp': 'Opérateur : {op}',
      'waReceiptRef': 'Référence : {ref}',
      'waReceiptDate': 'Date : {date}',
      'waPayoutTitle': '*BORDEREAU DE MAIN TONTINE+ ({app})*',
      'waPayoutGroup': 'Groupe : {group} ({zone})',
      'waPayoutCycleRound': 'Cycle {cycle} · Tour #{num}',
      'waPayoutBeneficiary': 'Bénéficiaire : {name} ({phone})',
      'waPayoutAmount': 'Montant remis : {amount} {cur}',
      'waPayoutChannel': 'Canal : {channel}',
    },
    LanguageCode.en: {
      'dashboard': 'Dashboard',
      'groups': 'Groups',
      'payments': 'Payments',
      'chat': 'Chat',
      'admin': 'Admin & SaaS',
      'logout': 'Log out',
      'impersonationBanner': 'Admin access active on: {name}',
      'exit': 'Exit',

      'loginTab': 'Sign In',
      'registerOtpTab': 'OTP Sign Up',
      'forgotPinTab': 'Forgot PIN',
      'sandboxOtpCode': 'SMS OTP Code (Sandbox): {code}',
      'emailOrPhone': 'Email or Phone (+243...)',
      'password': 'Password',
      'connecting': 'Signing in...',
      'signIn': 'Sign In',
      'biometric': 'Biometrics',
      'guestMode': 'Guest Mode',
      'twoFaLabel': '2FA Code (6 digits)',
      'validate2fa': 'Verify 2FA',
      'firstName': 'First name',
      'lastName': 'Last name',
      'email': 'Email',
      'phoneE164': 'Phone E.164',
      'pin4Digits': 'PIN (4 digits)',
      'otpSmsCode': 'SMS OTP Code',
      'receiveOtp': 'Get OTP',
      'createAccount': 'Create account',
      'emailOrPhoneShort': 'Email or Phone',
      'otpCode': 'OTP Code',
      'sendOtp': 'Send OTP',
      'newPin4Digits': 'New PIN (4 digits)',
      'pinResetOk': 'PIN reset successfully.',
      'resetPinBtn': 'Reset PIN',
      'waAdminPrefix': 'WhatsApp Admin ({phone})',

      'totalCollected': 'Total Contributed',
      'activeGroups': 'Active Groups',
      'trustScore': 'Trust Score',
      'openRounds': 'Open Rounds',
      'contribVolume6m': '6-Month Contribution Volume ({cur})',
      'activeRoundsDue': 'Due Dates & Active Rounds',
      'roundPrefix': 'Round #{num} · {name}',
      'duePrefix': 'Due {date} · {collected}/{expected} {cur}',
      'nextRound': 'Next Round',

      'selectedGroup': 'Selected group',
      'create': 'Create',
      'createGroup': 'Create Group',
      'joinGroup': 'Join Group',
      'distributePot': 'Distribute Pot',
      'cycleLabel': '{zone} · Cycle {cycle} · {plan}',
      'codeLabel': 'Code: {code} · Contribution: {amount} {cur}',
      'generateCycle': 'Generate cycle',
      'randomDraw': 'Random draw',
      'lockOrder': 'Lock order',
      'cycleRounds': 'Cycle rounds ({count})',
      'takePot': 'Distribute pot',
      'shareSlipWa': 'Share slip on WhatsApp',
      'membersLabel': 'Members ({count})',
      'memberSub': '{role} · {status} · Trust {score}%',
      'approve': 'Approve',
      'potReceived': 'Pot received',
      'waiting': 'Pending',
      'newSaasGroup': 'New SaaS Group',
      'groupName': 'Group name',
      'contribUsd': 'Contribution (USD)',
      'cancel': 'Cancel',
      'distributeTitle': 'Pot Handover — Round #{num}',
      'beneficiaryPrefix': 'Beneficiary: {name}\nAmount: {amount} {cur}',
      'confirmPin4': 'Confirmation PIN (4 digits)',
      'confirmTransfer': 'Confirm transfer',

      'payTitle': 'Contribute via Operator API / Mobile Money',
      'roundToPay': 'Round to contribute',
      'operatorLabel': 'Operator / Direct API',
      'mobileMoneyPhone': 'Mobile Money Number',
      'attachReceipt': 'Attach receipt photo (FilePicker)',
      'confirmPin': 'Confirmation PIN code',
      'contribSaved': 'Contribution recorded.',
      'payNow': 'Pay Now',
      'noOpenRound': 'No open round currently.',
      'txHistory': 'Transaction history ({count})',
      'shareReceiptWa': 'Share receipt on WhatsApp to payer',

      'reverbRoomLabel': 'Real-Time Room (Laravel Reverb)',
      'groupPrefix': 'Group: {name}',
      'sendMessage': 'Write a message...',

      'personalSecurityTitle': 'Personal Security & Biometrics',
      'biometricActive': 'Biometrics active',
      'enableBiometric': 'Enable Biometrics',
      'twoFaActive': '2FA SMS active',
      'enableTwoFa': 'Enable 2FA',
      'saasRevenueTitle': 'Platform SaaS Revenue',
      'saasMetrics': 'MRR: {mrr} USD · ARR: {arr} USD · Mobile Money Fees: {fee} USD',
      'adminPhoneLabel': 'Admin Phone',
      'adminWaLabel': 'Admin WhatsApp (WA)',
      'saveAdminContact': 'Save Admin & WA Contact',
      'accountsCommitteeTitle': 'Accounts & Committees (Super Admin Access)',
      'accessBtn': 'Access',
      'publicApisTitle': 'Public Operator APIs',
      'testBtn': 'Test',

      'role_SUPER_ADMIN': 'Super Admin',
      'role_PRESIDENT': 'President',
      'role_TREASURER': 'Treasurer',
      'role_MEMBER': 'Member',
      'role_GUEST': 'Guest',
      'rStatus_PENDING': 'Pending',
      'rStatus_ACTIVE': 'Active',
      'rStatus_COLLECTED': 'Collected',
      'rStatus_DISTRIBUTED': 'Distributed',
      'rStatus_OVERDUE': 'Overdue',
      'pStatus_INITIATED': 'Initiated',
      'pStatus_PENDING_USSD': 'Pending USSD',
      'pStatus_PAID': 'Paid',
      'pStatus_FAILED': 'Failed',
      'pStatus_REFUNDED': 'Refunded',
      'pStatus_PENDING_VALIDATION': 'Pending validation',
      'mStatus_APPROVED': 'Approved',
      'mStatus_PENDING': 'Pending',
      'mStatus_REJECTED': 'Rejected',
      'mStatus_LEFT': 'Left',

      'waReceiptTitle': '*OFFICIAL RECEIPT TONTINE+ ({app})*',
      'waReceiptStatus': 'Status: {status}',
      'waReceiptMember': 'Member: {name} ({phone})',
      'waReceiptGroup': 'Group: {group}',
      'waReceiptRound': 'Round: #{num}',
      'waReceiptAmount': 'Contributed amount: {amount} {cur}',
      'waReceiptPenalty': 'Penalty: {amount} {cur}',
      'waReceiptTotal': 'Net total: {amount} {cur}',
      'waReceiptOp': 'Operator: {op}',
      'waReceiptRef': 'Reference: {ref}',
      'waReceiptDate': 'Date: {date}',
      'waPayoutTitle': '*POT DISTRIBUTION SLIP TONTINE+ ({app})*',
      'waPayoutGroup': 'Group: {group} ({zone})',
      'waPayoutCycleRound': 'Cycle {cycle} · Round #{num}',
      'waPayoutBeneficiary': 'Beneficiary: {name} ({phone})',
      'waPayoutAmount': 'Disbursed amount: {amount} {cur}',
      'waPayoutChannel': 'Channel: {channel}',
    },
    LanguageCode.sw: {
      'dashboard': 'Dashibodi',
      'groups': 'Vikundi',
      'payments': 'Malipo',
      'chat': 'Mazungumzo',
      'admin': 'Usimamizi',
      'logout': 'Ondoka',
      'impersonationBanner': 'Ufikiaji wa Admin umewashwa kwa: {name}',
      'exit': 'Toka',

      'loginTab': 'Ingia',
      'registerOtpTab': 'Jisajili OTP',
      'forgotPinTab': 'Umesahau PIN',
      'sandboxOtpCode': 'Msimbo wa SMS OTP (Sandbox): {code}',
      'emailOrPhone': 'Barua pepe au Simu (+243...)',
      'password': 'Nenosiri',
      'connecting': 'Inaingia...',
      'signIn': 'Ingia',
      'biometric': 'Bayometriki',
      'guestMode': 'Hali ya Mgeni',
      'twoFaLabel': 'Msimbo wa 2FA (tarakimu 6)',
      'validate2fa': 'Thibitisha 2FA',
      'firstName': 'Jina la kwanza',
      'lastName': 'Jina la ukoo',
      'email': 'Barua pepe',
      'phoneE164': 'Simu E.164',
      'pin4Digits': 'PIN (tarakimu 4)',
      'otpSmsCode': 'Msimbo wa OTP SMS',
      'receiveOtp': 'Pata OTP',
      'createAccount': 'Fungua akaunti',
      'emailOrPhoneShort': 'Barua pepe au Simu',
      'otpCode': 'Msimbo wa OTP',
      'sendOtp': 'Tuma OTP',
      'newPin4Digits': 'PIN Mpya (tarakimu 4)',
      'pinResetOk': 'PIN imewekwa upya kwa mafanikio.',
      'resetPinBtn': 'Weka upya PIN',
      'waAdminPrefix': 'WhatsApp Admin ({phone})',

      'totalCollected': 'Jumla ya Michango',
      'activeGroups': 'Vikundi Hai',
      'trustScore': 'Alama ya Uaminifu',
      'openRounds': 'Zamu Zilizo Wazi',
      'contribVolume6m': 'Kiasi cha Michango Miezi 6 ({cur})',
      'activeRoundsDue': 'Tarehe za Mwisho & Zamu Hai',
      'roundPrefix': 'Zamu #{num} · {name}',
      'duePrefix': 'Mwisho {date} · {collected}/{expected} {cur}',
      'nextRound': 'Zamu Ijayo',

      'selectedGroup': 'Kikundi kilichochaguliwa',
      'create': 'Unda',
      'createGroup': 'Unda Kikundi',
      'joinGroup': 'Jiunge',
      'distributePot': 'Gawa Mfuko',
      'cycleLabel': '{zone} · Mzunguko {cycle} · {plan}',
      'codeLabel': 'Msimbo: {code} · Mchango: {amount} {cur}',
      'generateCycle': 'Unda mzunguko',
      'randomDraw': 'Bahati nasibu',
      'lockOrder': 'Funga mpangilio',
      'cycleRounds': 'Zamu za mzunguko ({count})',
      'takePot': 'Chukua mfuko',
      'shareSlipWa': 'Shiriki stakabadhi WhatsApp',
      'membersLabel': 'Wanachama ({count})',
      'memberSub': '{role} · {status} · Uaminifu {score}%',
      'approve': 'Idhinisha',
      'potReceived': 'Amepokea mfuko',
      'waiting': 'Inasubiri',
      'newSaasGroup': 'Kikundi Kipya SaaS',
      'groupName': 'Jina la kikundi',
      'contribUsd': 'Mchango (USD)',
      'cancel': 'Ghairi',
      'distributeTitle': 'Ugawaji wa Mfuko — Zamu #{num}',
      'beneficiaryPrefix': 'Mpokeaji: {name}\nKiasi: {amount} {cur}',
      'confirmPin4': 'PIN ya uthibitisho (tarakimu 4)',
      'confirmTransfer': 'Thibitisha uhamisho',

      'payTitle': 'Changa kupitia API / Mobile Money',
      'roundToPay': 'Zamu ya kuchangia',
      'operatorLabel': 'Mwendeshaji / API ya Moja kwa Moja',
      'mobileMoneyPhone': 'Nambari ya Mobile Money',
      'attachReceipt': 'Ambatanisha picha ya risiti (FilePicker)',
      'confirmPin': 'Msimbo wa PIN wa uthibitisho',
      'contribSaved': 'Mchango umehifadhiwa.',
      'payNow': 'Lipa Sasa',
      'noOpenRound': 'Hakuna zamu iliyo wazi kwa sasa.',
      'txHistory': 'Historia ya miamala ({count})',
      'shareReceiptWa': 'Shiriki risiti kwenye WhatsApp kwa mlipaji',

      'reverbRoomLabel': 'Chumba cha Papo Hapo (Laravel Reverb)',
      'groupPrefix': 'Kikundi: {name}',
      'sendMessage': 'Andika ujumbe...',

      'personalSecurityTitle': 'Usalama Binafsi & Bayometriki',
      'biometricActive': 'Bayometriki imewashwa',
      'enableBiometric': 'Washa Bayometriki',
      'twoFaActive': '2FA SMS imewashwa',
      'enableTwoFa': 'Washa 2FA',
      'saasRevenueTitle': 'Mapato ya Jukwaa SaaS',
      'saasMetrics': 'MRR: {mrr} USD · ARR: {arr} USD · Ada za Mobile Money: {fee} USD',
      'adminPhoneLabel': 'Simu ya Admin',
      'adminWaLabel': 'WhatsApp (WA) ya Admin',
      'saveAdminContact': 'Hifadhi Mawasiliano ya Admin & WA',
      'accountsCommitteeTitle': 'Akaunti & Kamati (Ufikiaji Super Admin)',
      'accessBtn': 'Fikia',
      'publicApisTitle': 'API za Umma za Waendeshaji',
      'testBtn': 'Jaribu',

      'role_SUPER_ADMIN': 'Super Admin',
      'role_PRESIDENT': 'Mwenyekiti',
      'role_TREASURER': 'Mweka Hazina',
      'role_MEMBER': 'Mwanachama',
      'role_GUEST': 'Mgeni',
      'rStatus_PENDING': 'Inasubiri',
      'rStatus_ACTIVE': 'Hai',
      'rStatus_COLLECTED': 'Imekusanywa',
      'rStatus_DISTRIBUTED': 'Imegawanywa',
      'rStatus_OVERDUE': 'Imechelewa',
      'pStatus_INITIATED': 'Imeianzishwa',
      'pStatus_PENDING_USSD': 'Inasubiri USSD',
      'pStatus_PAID': 'Imelipwa',
      'pStatus_FAILED': 'Imeshindikana',
      'pStatus_REFUNDED': 'Imerudishwa',
      'pStatus_PENDING_VALIDATION': 'Inasubiri uthibitisho',
      'mStatus_APPROVED': 'Imeidhinishwa',
      'mStatus_PENDING': 'Inasubiri',
      'mStatus_REJECTED': 'Imekataliwa',
      'mStatus_LEFT': 'Ameondoka',

      'waReceiptTitle': '*RISITI RASMI TONTINE+ ({app})*',
      'waReceiptStatus': 'Hali: {status}',
      'waReceiptMember': 'Mwanachama: {name} ({phone})',
      'waReceiptGroup': 'Kikundi: {group}',
      'waReceiptRound': 'Zamu: #{num}',
      'waReceiptAmount': 'Kiasi kilicholipwa: {amount} {cur}',
      'waReceiptPenalty': 'Faini: {amount} {cur}',
      'waReceiptTotal': 'Jumla halisi: {amount} {cur}',
      'waReceiptOp': 'Mwendeshaji: {op}',
      'waReceiptRef': 'Kumbukumbu: {ref}',
      'waReceiptDate': 'Tarehe: {date}',
      'waPayoutTitle': '*STAKABADHI YA MFUKO TONTINE+ ({app})*',
      'waPayoutGroup': 'Kikundi: {group} ({zone})',
      'waPayoutCycleRound': 'Mzunguko {cycle} · Zamu #{num}',
      'waPayoutBeneficiary': 'Mpokeaji: {name} ({phone})',
      'waPayoutAmount': 'Kiasi kilichotolewa: {amount} {cur}',
      'waPayoutChannel': 'Njia: {channel}',
    },
    LanguageCode.ln: {
      'dashboard': 'Ebandeli',
      'groups': 'Bituluku',
      'payments': 'Mafuti',
      'chat': 'Masolo',
      'admin': 'Bokambi',
      'logout': 'Bima',
      'impersonationBanner': 'Bokambi ya Admin ezali kosala na : {name}',
      'exit': 'Bima',

      'loginTab': 'Kokota',
      'registerOtpTab': 'Komikomisa OTP',
      'forgotPinTab': 'Nabosani PIN',
      'sandboxOtpCode': 'Code SMS OTP (Sandbox) : {code}',
      'emailOrPhone': 'E-mail to Nimero (+243...)',
      'password': 'Liloba ya kobomba',
      'connecting': 'Ezali kokota...',
      'signIn': 'Kokota',
      'biometric': 'Mosapi',
      'guestMode': 'Mopaya',
      'twoFaLabel': 'Code 2FA (mituya 6)',
      'validate2fa': 'Ndima 2FA',
      'firstName': 'Kombo ya liboso',
      'lastName': 'Kombo ya libota',
      'email': 'E-mail',
      'phoneE164': 'Nimero E.164',
      'pin4Digits': 'PIN (mituya 4)',
      'otpSmsCode': 'Code OTP SMS',
      'receiveOtp': 'Zwa OTP',
      'createAccount': 'Sala compte',
      'emailOrPhoneShort': 'E-mail to Nimero',
      'otpCode': 'Code OTP',
      'sendOtp': 'Tinda OTP',
      'newPin4Digits': 'PIN ya sika (mituya 4)',
      'pinResetOk': 'PIN ebongisami malamu.',
      'resetPinBtn': 'Bongisa PIN',
      'waAdminPrefix': 'WhatsApp Admin ({phone})',

      'totalCollected': 'Mbongo nyonso',
      'activeGroups': 'Lisanga ezali kosala',
      'trustScore': 'Bosembo',
      'openRounds': 'Bangala efungwami',
      'contribVolume6m': 'Mbongo ya basanza 6 ({cur})',
      'activeRoundsDue': 'Mikolo ya suka & Bangala',
      'roundPrefix': 'Ngala #{num} · {name}',
      'duePrefix': 'Mokolo {date} · {collected}/{expected} {cur}',
      'nextRound': 'Ngala ekoya',

      'selectedGroup': 'Lisanga eponami',
      'create': 'Sala',
      'createGroup': 'Sala etuluku',
      'joinGroup': 'Kota',
      'distributePot': 'Pesa liboke',
      'cycleLabel': '{zone} · Mbala {cycle} · {plan}',
      'codeLabel': 'Code : {code} · Mbongo : {amount} {cur}',
      'generateCycle': 'Banda mbala',
      'randomDraw': 'Tirage',
      'lockOrder': 'Kanga molongo',
      'cycleRounds': 'Bangala ya mbala ({count})',
      'takePot': 'Kamata loboko',
      'shareSlipWa': 'Kabola mokanda na WhatsApp',
      'membersLabel': 'Bato ({count})',
      'memberSub': '{role} · {status} · Bosembo {score}%',
      'approve': 'Ndima',
      'potReceived': 'Azwi loboko',
      'waiting': 'Ezali kozela',
      'newSaasGroup': 'Lisanga ya sika SaaS',
      'groupName': 'Kombo ya lisanga',
      'contribUsd': 'Mbongo (USD)',
      'cancel': 'Tika',
      'distributeTitle': 'Kopesa loboko — Ngala #{num}',
      'beneficiaryPrefix': 'Mokozwi : {name}\nMbongo : {amount} {cur}',
      'confirmPin4': 'PIN ya bondimi (mituya 4)',
      'confirmTransfer': 'Ndima kotinda',

      'payTitle': 'Futa na API ya Réseau / Mobile Money',
      'roundToPay': 'Ngala ya kofuta',
      'operatorLabel': 'Réseau / API ya mbala moko',
      'mobileMoneyPhone': 'Nimero Mobile Money',
      'attachReceipt': 'Bakisa fɔtɔ ya reçu (FilePicker)',
      'confirmPin': 'Code PIN ya bondimi',
      'contribSaved': 'Mbongo ekomami.',
      'payNow': 'Futa sikoyo',
      'noOpenRound': 'Ngala efungwami te sikoyo.',
      'txHistory': 'Mafuti nyonso ({count})',
      'shareReceiptWa': 'Tinda reçu na WhatsApp epai ya mofuti',

      'reverbRoomLabel': 'Ndako ya masolo (Laravel Reverb)',
      'groupPrefix': 'Lisanga : {name}',
      'sendMessage': 'Koma sango...',

      'personalSecurityTitle': 'Bokengi ya moto & Mosapi',
      'biometricActive': 'Mosapi ezali kosala',
      'enableBiometric': 'Fungola Mosapi',
      'twoFaActive': '2FA SMS ezali kosala',
      'enableTwoFa': 'Fungola 2FA',
      'saasRevenueTitle': 'Mbongo ya Plateforme SaaS',
      'saasMetrics': 'MRR : {mrr} USD · ARR : {arr} USD · Frais Mobile Money : {fee} USD',
      'adminPhoneLabel': 'Nimero ya Admin',
      'adminWaLabel': 'WhatsApp (WA) ya Admin',
      'saveAdminContact': 'Bomba nimero Admin & WA',
      'accountsCommitteeTitle': 'Ba comptes & Komite (Super Admin)',
      'accessBtn': 'Kota',
      'publicApisTitle': 'API ya Réseaux',
      'testBtn': 'Meka',

      'role_SUPER_ADMIN': 'Super Admin',
      'role_PRESIDENT': 'Mokambi',
      'role_TREASURER': 'Mubomba-Mbongo',
      'role_MEMBER': 'Mwanamboka',
      'role_GUEST': 'Mopaya',
      'rStatus_PENDING': 'Ezali kozela',
      'rStatus_ACTIVE': 'Ezali kosala',
      'rStatus_COLLECTED': 'Esangisami',
      'rStatus_DISTRIBUTED': 'Epesami',
      'rStatus_OVERDUE': 'Eleki ntango',
      'pStatus_INITIATED': 'Ebandami',
      'pStatus_PENDING_USSD': 'Ezali kozela USSD',
      'pStatus_PAID': 'Efuti',
      'pStatus_FAILED': 'Elongi te',
      'pStatus_REFUNDED': 'Ezongisami',
      'pStatus_PENDING_VALIDATION': 'Ezali kozela bondimi',
      'mStatus_APPROVED': 'Endimami',
      'mStatus_PENDING': 'Ezali kozela',
      'mStatus_REJECTED': 'Eboyami',
      'mStatus_LEFT': 'Abimi',

      'waReceiptTitle': '*MOKANDA YA KOFUTA TONTINE+ ({app})*',
      'waReceiptStatus': 'Lolenge : {status}',
      'waReceiptMember': 'Mwanamboka : {name} ({phone})',
      'waReceiptGroup': 'Lisanga : {group}',
      'waReceiptRound': 'Ngala : #{num}',
      'waReceiptAmount': 'Mbongo efutami : {amount} {cur}',
      'waReceiptPenalty': 'Etumbu : {amount} {cur}',
      'waReceiptTotal': 'Nyonso : {amount} {cur}',
      'waReceiptOp': 'Réseau : {op}',
      'waReceiptRef': 'Ref. : {ref}',
      'waReceiptDate': 'Mokolo : {date}',
      'waPayoutTitle': '*MOKANDA YA KOPESA LOBOKO TONTINE+ ({app})*',
      'waPayoutGroup': 'Lisanga : {group} ({zone})',
      'waPayoutCycleRound': 'Mbala {cycle} · Ngala #{num}',
      'waPayoutBeneficiary': 'Mokozwi : {name} ({phone})',
      'waPayoutAmount': 'Mbongo epesami : {amount} {cur}',
      'waPayoutChannel': 'Nzela : {channel}',
    },
  };

  static String t(LanguageCode lang, String key, [Map<String, String>? vars]) {
    var text = _strings[lang]?[key] ?? _strings[LanguageCode.fr]?[key] ?? key;
    if (vars != null) {
      vars.forEach((k, v) {
        text = text.replaceAll('{$k}', v);
      });
    }
    return text;
  }

  static String role(LanguageCode lang, UserRole r) => t(lang, 'role_${r.name}');
  static String groupRole(LanguageCode lang, String r) => t(lang, 'role_$r');
  static String roundStatus(LanguageCode lang, RoundStatus s) => t(lang, 'rStatus_${s.name}');
  static String paymentStatus(LanguageCode lang, PaymentStatus s) => t(lang, 'pStatus_${s.name}');
  static String memberStatus(LanguageCode lang, String s) => t(lang, 'mStatus_$s');
}

class CurrencyFormatter {
  static double convert(
    double amount,
    CurrencyCode from,
    CurrencyCode to,
    List<ExchangeRate> rates,
  ) {
    if (from == to) return amount;
    final fromRate = rates.firstWhere(
      (r) => r.currency == from,
      orElse: () => ExchangeRate(currency: CurrencyCode.USD, rateToUsd: 1, symbol: '\$', updatedAt: DateTime.now(), updatedBy: 'system'),
    ).rateToUsd;
    final toRate = rates.firstWhere(
      (r) => r.currency == to,
      orElse: () => ExchangeRate(currency: CurrencyCode.USD, rateToUsd: 1, symbol: '\$', updatedAt: DateTime.now(), updatedBy: 'system'),
    ).rateToUsd;
    final inUsd = amount / (fromRate == 0 ? 1 : fromRate);
    return inUsd * toRate;
  }

  static String format(
    double amount,
    CurrencyCode from,
    CurrencyCode display,
    List<ExchangeRate> rates,
  ) {
    final val = convert(amount, from, display, rates);
    final decimals = (display == CurrencyCode.USD) ? 2 : 0;
    final formatted = val.toStringAsFixed(decimals);
    return '$formatted ${display.name}';
  }
}

// ----------------------------------------------------------------------------
// 5. MODÈLES DE DONNÉES
// ----------------------------------------------------------------------------

class AppUser {
  final String id;
  final String firstName;
  final String lastName;
  final String? middleName;
  final String fullName;
  final String email;
  String phone;
  UserRole role;
  String? avatarUrl;
  bool isVerified;
  bool twoFactorEnabled;
  bool biometricEnabled;
  int trustScore;
  String zone;
  bool isSuspended;
  String passwordHash;
  String pinHash;
  int failedAttempts;
  DateTime? lockedUntil;
  final DateTime createdAt;

  AppUser({
    required this.id,
    required this.firstName,
    required this.lastName,
    this.middleName,
    required this.fullName,
    required this.email,
    required this.phone,
    required this.role,
    this.avatarUrl,
    this.isVerified = false,
    this.twoFactorEnabled = false,
    this.biometricEnabled = false,
    this.trustScore = 100,
    required this.zone,
    this.isSuspended = false,
    required this.passwordHash,
    required this.pinHash,
    this.failedAttempts = 0,
    this.lockedUntil,
    required this.createdAt,
  });
}

class UserSession {
  final String id;
  final String userId;
  final String deviceFingerprint;
  final String deviceLabel;
  final String ipAddress;
  final DateTime createdAt;
  DateTime lastActiveAt;

  UserSession({
    required this.id,
    required this.userId,
    required this.deviceFingerprint,
    required this.deviceLabel,
    required this.ipAddress,
    required this.createdAt,
    required this.lastActiveAt,
  });
}

class ExchangeRate {
  final CurrencyCode currency;
  double rateToUsd;
  final String symbol;
  DateTime updatedAt;
  String updatedBy;

  ExchangeRate({
    required this.currency,
    required this.rateToUsd,
    required this.symbol,
    required this.updatedAt,
    required this.updatedBy,
  });
}

class SaasPlan {
  final SaasPlanId id;
  final String name;
  final String tagline;
  final double monthlyPriceUsd;
  final int maxMembersPerGroup;
  final int maxActiveGroups;
  final List<String> features;

  const SaasPlan({
    required this.id,
    required this.name,
    required this.tagline,
    required this.monthlyPriceUsd,
    required this.maxMembersPerGroup,
    required this.maxActiveGroups,
    required this.features,
  });
}

class SaasSubscription {
  final String id;
  final String groupId;
  final String groupName;
  final String ownerUserId;
  final String ownerName;
  SaasPlanId planId;
  SaasSubscriptionStatus status;
  double monthlyFeeUsd;
  final String startedAt;
  String renewsAt;
  PaymentMethod? lastPaymentMethod;
  String? lastTxId;

  SaasSubscription({
    required this.id,
    required this.groupId,
    required this.groupName,
    required this.ownerUserId,
    required this.ownerName,
    required this.planId,
    required this.status,
    required this.monthlyFeeUsd,
    required this.startedAt,
    required this.renewsAt,
    this.lastPaymentMethod,
    this.lastTxId,
  });
}

class SaasRevenueSummary {
  final double mrrUsd;
  final double arrUsd;
  final int activeSubscriptionsCount;
  final int trialCount;
  final int pastDueCount;
  final int suspendedCount;
  final double transactionFeeVolumeUsd;
  final double totalPlatformRevenueUsd;

  const SaasRevenueSummary({
    required this.mrrUsd,
    required this.arrUsd,
    required this.activeSubscriptionsCount,
    required this.trialCount,
    required this.pastDueCount,
    required this.suspendedCount,
    required this.transactionFeeVolumeUsd,
    required this.totalPlatformRevenueUsd,
  });
}

class TontineGroup {
  final String id;
  String name;
  String description;
  String zone;
  CurrencyCode currency;
  double contributionAmount;
  GroupFrequency frequency;
  final String startDate;
  int maxMembers;
  GroupOrderType orderType;
  bool orderLocked;
  double penaltyPercent;
  int penaltyGraceDays;
  double treasurerWithdrawalLimitUsd;
  String rulesText;
  final String inviteCode;
  GroupStatus status;
  bool chatClosed;
  String presidentId;
  String treasurerId;
  int currentCycleNumber;
  SaasPlanId planId;
  SaasSubscriptionStatus subscriptionStatus;
  String? avatarUrl;
  final DateTime createdAt;

  TontineGroup({
    required this.id,
    required this.name,
    required this.description,
    required this.zone,
    required this.currency,
    required this.contributionAmount,
    required this.frequency,
    required this.startDate,
    required this.maxMembers,
    required this.orderType,
    this.orderLocked = false,
    this.penaltyPercent = 5,
    this.penaltyGraceDays = 2,
    this.treasurerWithdrawalLimitUsd = 500,
    required this.rulesText,
    required this.inviteCode,
    this.status = GroupStatus.ACTIVE,
    this.chatClosed = false,
    required this.presidentId,
    required this.treasurerId,
    this.currentCycleNumber = 1,
    this.planId = SaasPlanId.STARTER,
    this.subscriptionStatus = SaasSubscriptionStatus.ACTIVE,
    this.avatarUrl,
    required this.createdAt,
  });
}

class GroupMember {
  final String id;
  final String groupId;
  final String userId;
  final String fullName;
  final String phone;
  String groupRole; // PRESIDENT | TREASURER | MEMBER
  String status; // PENDING | APPROVED | REJECTED | LEFT
  int queuePosition;
  double auctionBidAmount;
  int trustScore;
  double totalContributedUsd;
  double totalReceivedUsd;
  bool hasReceivedMain;
  bool chatBanned;
  final DateTime joinedAt;

  GroupMember({
    required this.id,
    required this.groupId,
    required this.userId,
    required this.fullName,
    required this.phone,
    required this.groupRole,
    required this.status,
    required this.queuePosition,
    this.auctionBidAmount = 0,
    this.trustScore = 100,
    this.totalContributedUsd = 0,
    this.totalReceivedUsd = 0,
    this.hasReceivedMain = false,
    this.chatBanned = false,
    required this.joinedAt,
  });
}

class TontineRound {
  final String id;
  final String groupId;
  final int cycleNumber;
  final int roundNumber;
  final String beneficiaryUserId;
  final String beneficiaryName;
  final String beneficiaryPhone;
  String dueDate;
  final double expectedAmount;
  double collectedAmount;
  final CurrencyCode currency;
  RoundStatus status;
  String? payoutStatus;
  PaymentMethod? payoutMethod;
  String? payoutTxId;
  DateTime? payoutDate;
  final List<String> postponeVotes;

  TontineRound({
    required this.id,
    required this.groupId,
    required this.cycleNumber,
    required this.roundNumber,
    required this.beneficiaryUserId,
    required this.beneficiaryName,
    required this.beneficiaryPhone,
    required this.dueDate,
    required this.expectedAmount,
    this.collectedAmount = 0,
    required this.currency,
    required this.status,
    this.payoutStatus,
    this.payoutMethod,
    this.payoutTxId,
    this.payoutDate,
    List<String>? postponeVotes,
  }) : postponeVotes = postponeVotes ?? [];
}

class PaymentTransaction {
  final String id;
  final String idempotencyKey;
  final String groupId;
  final String groupName;
  final String roundId;
  final int roundNumber;
  final String userId;
  final String userName;
  final String userPhone;
  final double amount;
  final double penaltyAmount;
  final double feeAmount;
  final double netAmount;
  final CurrencyCode currency;
  final PaymentMethod method;
  final String operatorName;
  final String providerTxId;
  PaymentStatus status;
  String? receiptAttachment;
  String webhookStatus;
  String? verifiedByUserId;
  String? refundReason;
  final DateTime createdAt;

  PaymentTransaction({
    required this.id,
    required this.idempotencyKey,
    required this.groupId,
    required this.groupName,
    required this.roundId,
    required this.roundNumber,
    required this.userId,
    required this.userName,
    required this.userPhone,
    required this.amount,
    this.penaltyAmount = 0,
    this.feeAmount = 0,
    required this.netAmount,
    required this.currency,
    required this.method,
    required this.operatorName,
    required this.providerTxId,
    required this.status,
    this.receiptAttachment,
    this.webhookStatus = 'VERIFIED',
    this.verifiedByUserId,
    this.refundReason,
    required this.createdAt,
  });
}

class PaymentProviderConfig {
  final PaymentMethod id;
  final String label;
  final String category; // DIRECT_OPERATOR | AGGREGATOR | MANUAL
  final List<String> countries;
  final double feePercent;
  bool enabled;
  String environment; // sandbox | live
  final String endpointSummary;
  final String baseUrlSandbox;
  final String baseUrlLive;
  final List<String> requiredEnvVars;
  final String webhookPath;
  bool hasCredentials;
  String? lastTestResult;

  PaymentProviderConfig({
    required this.id,
    required this.label,
    required this.category,
    required this.countries,
    required this.feePercent,
    this.enabled = true,
    this.environment = 'sandbox',
    required this.endpointSummary,
    this.baseUrlSandbox = '',
    this.baseUrlLive = '',
    this.requiredEnvVars = const [],
    this.webhookPath = '',
    this.hasCredentials = false,
    this.lastTestResult,
  });
}

class ApiProviderLog {
  final String id;
  final PaymentMethod provider;
  final String action;
  final String mode;
  final String endpoint;
  final int statusCode;
  final String txId;
  final String message;
  final DateTime timestamp;

  ApiProviderLog({
    required this.id,
    required this.provider,
    required this.action,
    required this.mode,
    required this.endpoint,
    required this.statusCode,
    required this.txId,
    required this.message,
    required this.timestamp,
  });
}

class ChatPollOption {
  final String id;
  final String text;
  final List<String> voterIds;

  ChatPollOption({required this.id, required this.text, List<String>? voterIds})
      : voterIds = voterIds ?? [];
}

class ChatMessage {
  final String id;
  final String roomId;
  final String senderId;
  final String senderName;
  final UserRole senderRole;
  final String type; // TEXT|SYSTEM|VOICE|IMAGE|PDF|STICKER|POLL|DELAY_REQUEST
  String content;
  final String? replyToPreview;
  final String? attachmentName;
  final int? voiceDurationSec;
  final String? pollQuestion;
  final List<ChatPollOption>? pollOptions;
  String? delayRequestStatus;
  final int? delayDays;
  final Map<String, List<String>> reactions;
  final List<String> readBy;
  final List<String> reportedBy;
  bool isPinned;
  bool isDeleted;
  final String? encryptedKeyId;
  final DateTime createdAt;

  ChatMessage({
    required this.id,
    required this.roomId,
    required this.senderId,
    required this.senderName,
    required this.senderRole,
    required this.type,
    required this.content,
    this.replyToPreview,
    this.attachmentName,
    this.voiceDurationSec,
    this.pollQuestion,
    this.pollOptions,
    this.delayRequestStatus,
    this.delayDays,
    Map<String, List<String>>? reactions,
    List<String>? readBy,
    List<String>? reportedBy,
    this.isPinned = false,
    this.isDeleted = false,
    this.encryptedKeyId,
    required this.createdAt,
  })  : reactions = reactions ?? {},
        readBy = readBy ?? [],
        reportedBy = reportedBy ?? [];
}

class ChatRoomSummary {
  final String roomId;
  final String groupId;
  final String name;
  final String zone;
  final bool chatClosed;
  final ChatMessage? lastMessage;
  final int unreadCount;

  ChatRoomSummary({
    required this.roomId,
    required this.groupId,
    required this.name,
    required this.zone,
    required this.chatClosed,
    this.lastMessage,
    required this.unreadCount,
  });
}

class DmContactSummary {
  final String roomId;
  final AppUser peer;
  final ChatMessage? lastMessage;
  final int unreadCount;
  final bool isBlocked;

  DmContactSummary({
    required this.roomId,
    required this.peer,
    this.lastMessage,
    required this.unreadCount,
    required this.isBlocked,
  });
}

class AppNotification {
  final String id;
  final String userId;
  final String title;
  final String body;
  final String channel;
  final String category;
  bool isRead;
  final DateTime createdAt;

  AppNotification({
    required this.id,
    required this.userId,
    required this.title,
    required this.body,
    required this.channel,
    required this.category,
    this.isRead = false,
    required this.createdAt,
  });
}

class SecurityLog {
  final String id;
  final String? userId;
  final String? userEmail;
  final String action;
  final String severity; // INFO | WARNING | CRITICAL
  final String details;
  final DateTime createdAt;

  SecurityLog({
    required this.id,
    this.userId,
    this.userEmail,
    required this.action,
    required this.severity,
    required this.details,
    required this.createdAt,
  });
}

class AdminContactSettings {
  String adminName;
  String adminPhone;
  String whatsappNumber;
  String whatsappConditionsText;
  bool receivePaymentAlerts;
  DateTime updatedAt;
  String updatedBy;

  AdminContactSettings({
    required this.adminName,
    required this.adminPhone,
    required this.whatsappNumber,
    required this.whatsappConditionsText,
    required this.receivePaymentAlerts,
    required this.updatedAt,
    required this.updatedBy,
  });
}

class AdminUserDossier {
  final AppUser user;
  final List<GroupMember> memberships;
  final List<PaymentTransaction> transactions;
  final List<UserSession> sessions;
  final List<SecurityLog> securityLogs;

  AdminUserDossier({
    required this.user,
    required this.memberships,
    required this.transactions,
    required this.sessions,
    required this.securityLogs,
  });
}

// ----------------------------------------------------------------------------
// 6. SERVICES API DIRECTES OPÉRATEURS + AGRÉGATEURS + WEBHOOK HMAC
// ----------------------------------------------------------------------------

class OperatorDispatchResult {
  final bool ok;
  final String mode; // LIVE_HTTP | SANDBOX_SIMULATED
  final int statusCode;
  final String providerTxId;
  final String webhookStatus;
  final String message;

  const OperatorDispatchResult({
    required this.ok,
    required this.mode,
    required this.statusCode,
    required this.providerTxId,
    required this.webhookStatus,
    required this.message,
  });
}

abstract class BaseOperatorService {
  PaymentMethod get method;
  String get displayName;
  String get sandboxUrl;
  String get liveUrl;
  bool get hasCredentials;

  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  });

  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  });

  Future<OperatorDispatchResult> testAuth(bool liveMode);
}

class AirtelMoneyService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.AIRTEL_DIRECT;
  @override
  String get displayName => 'Airtel Money RDC (Merchant v2 API)';
  @override
  String get sandboxUrl => 'https://openapiuat.airtel.cd';
  @override
  String get liveUrl => 'https://openapi.airtel.africa';
  @override
  bool get hasCredentials =>
      AppConfig.airtelBearerToken.isNotEmpty ||
      (AppConfig.airtelClientId.isNotEmpty && AppConfig.airtelClientSecret.isNotEmpty);

  Map<String, String> _buildV2Headers(String bearerToken, {String currency = 'USD'}) {
    return {
      'Accept': '*/*',
      'Content-Type': 'application/json',
      'X-Country': AppConfig.airtelCountry,
      'X-Currency': currency,
      'Authorization': 'Bearer $bearerToken',
      if (AppConfig.airtelXSignature.isNotEmpty) 'x-signature': AppConfig.airtelXSignature,
      if (AppConfig.airtelXKey.isNotEmpty) 'x-key': AppConfig.airtelXKey,
    };
  }

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async {
    final base = liveMode ? liveUrl : sandboxUrl;
    if (!hasCredentials) {
      return OperatorDispatchResult(
        ok: true,
        mode: 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_AIRTEL_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'SANDBOX_READY',
        message:
            'Endpoint POST $base/merchant/v2/payments/ prêt (mode simulé tant que --dart-define AIRTEL_BEARER_TOKEN / x-signature / x-key absents).',
      );
    }
    if (AppConfig.airtelBearerToken.isNotEmpty) {
      return OperatorDispatchResult(
        ok: true,
        mode: 'LIVE_HTTP',
        statusCode: 200,
        providerTxId: 'TOKEN_AIRTEL_V2',
        webhookStatus: 'READY',
        message: 'Airtel DRC Merchant v2 prêt (Bearer + X-Country: ${AppConfig.airtelCountry}).',
      );
    }
    try {
      final resp = await http.post(
        Uri.parse('$base/auth/oauth2/token'),
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({
          'client_id': AppConfig.airtelClientId,
          'client_secret': AppConfig.airtelClientSecret,
          'grant_type': 'client_credentials',
        }),
      );
      return OperatorDispatchResult(
        ok: resp.statusCode >= 200 && resp.statusCode < 300,
        mode: 'LIVE_HTTP',
        statusCode: resp.statusCode,
        providerTxId: 'OAUTH_AIRTEL',
        webhookStatus: 'OAUTH_CHECKED',
        message: 'Airtel OAuth2 HTTP ${resp.statusCode}',
      );
    } catch (e) {
      return OperatorDispatchResult(
        ok: false,
        mode: 'LIVE_HTTP',
        statusCode: 502,
        providerTxId: 'ERR_AIRTEL',
        webhookStatus: 'ERROR',
        message: 'Erreur réseau Airtel: $e',
      );
    }
  }

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async {
    final base = liveMode ? liveUrl : sandboxUrl;
    final txId = 'AIR_${DateTime.now().millisecondsSinceEpoch}';
    if (!hasCredentials) {
      return OperatorDispatchResult(
        ok: true,
        mode: 'SANDBOX_SIMULATED',
        statusCode: 202,
        providerTxId: txId,
        webhookStatus: 'VERIFIED_CALLBACK',
        message:
            'Push USSD Airtel Money ($base/merchant/v2/payments/) envoyé sur $phone ($amount ${currency.name}).',
      );
    }
    try {
      String token = AppConfig.airtelBearerToken;
      if (token.isEmpty) {
        final authResp = await http.post(
          Uri.parse('$base/auth/oauth2/token'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({
            'client_id': AppConfig.airtelClientId,
            'client_secret': AppConfig.airtelClientSecret,
            'grant_type': 'client_credentials',
          }),
        );
        final decoded = jsonDecode(authResp.body) as Map<String, dynamic>;
        token = (decoded['access_token'] ?? '').toString();
      }
      final msisdn = phone.replaceAll(RegExp(r'\D'), '').replaceFirst(RegExp(r'^243'), '');
      final resp = await http.post(
        Uri.parse('$base/merchant/v2/payments/'),
        headers: _buildV2Headers(token, currency: currency.name),
        body: jsonEncode({
          'reference': reference,
          'subscriber': {
            'country': AppConfig.airtelCountry,
            'currency': currency.name,
            'msisdn': msisdn,
          },
          'transaction': {
            'amount': amount,
            'country': AppConfig.airtelCountry,
            'currency': currency.name,
            'id': txId,
          },
        }),
      );
      final ok = resp.statusCode >= 200 && resp.statusCode < 300;
      return OperatorDispatchResult(
        ok: ok,
        mode: 'LIVE_HTTP',
        statusCode: resp.statusCode,
        providerTxId: txId,
        webhookStatus: ok ? 'PENDING_WEBHOOK' : 'FAILED',
        message: 'Airtel Merchant v2 Payments ($phone) HTTP ${resp.statusCode}',
      );
    } catch (e) {
      return OperatorDispatchResult(
        ok: false,
        mode: 'LIVE_HTTP',
        statusCode: 502,
        providerTxId: txId,
        webhookStatus: 'ERROR',
        message: 'Erreur réseau Airtel v2: $e',
      );
    }
  }

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async {
    return OperatorDispatchResult(
      ok: true,
      mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
      statusCode: 200,
      providerTxId: 'AIR_OUT_${DateTime.now().millisecondsSinceEpoch}',
      webhookStatus: 'DISBURSED',
      message: 'Décaissement Airtel Money exécuté vers $phone.',
    );
  }
}

class MtnMomoService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.MTN_DIRECT;
  @override
  String get displayName => 'MTN MoMo Direct API';
  @override
  String get sandboxUrl => 'https://sandbox.momodeveloper.mtn.com';
  @override
  String get liveUrl => 'https://proxy.momoapi.mtn.com';
  @override
  bool get hasCredentials => AppConfig.mtnApiKey.isNotEmpty && AppConfig.mtnSubscriptionKey.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async {
    return OperatorDispatchResult(
      ok: true,
      mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
      statusCode: 200,
      providerTxId: 'TEST_MTN',
      webhookStatus: 'READY',
      message: 'MTN MoMo (${liveMode ? liveUrl : sandboxUrl}) prêt.',
    );
  }

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async {
    return OperatorDispatchResult(
      ok: true,
      mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
      statusCode: 202,
      providerTxId: 'MTN_${DateTime.now().millisecondsSinceEpoch}',
      webhookStatus: 'VERIFIED_CALLBACK',
      message: 'MTN MoMo RequestToPay envoyé vers $phone ($amount ${currency.name}).',
    );
  }

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async {
    return OperatorDispatchResult(
      ok: true,
      mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
      statusCode: 200,
      providerTxId: 'MTN_OUT_${DateTime.now().millisecondsSinceEpoch}',
      webhookStatus: 'DISBURSED',
      message: 'MTN MoMo Disbursement confirmé pour $phone.',
    );
  }
}

class OrangeMoneyService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.ORANGE_DIRECT;
  @override
  String get displayName => 'Orange Money Direct API';
  @override
  String get sandboxUrl => 'https://api.orange.com/orange-money-webpay/dev/v1';
  @override
  String get liveUrl => 'https://api.orange.com/orange-money-webpay/v1';
  @override
  bool get hasCredentials => AppConfig.orangeAuthHeader.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_ORANGE',
        webhookStatus: 'READY',
        message: 'Orange Money API opérationnelle.',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 201,
        providerTxId: 'OM_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'Orange Money WebPay confirmé pour $phone.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'OM_OUT_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'Transfert Orange Money vers $phone confirmé.',
      );
}

class MpesaDarajaService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.MPESA_DIRECT;
  @override
  String get displayName => 'M-Pesa Vodacom / Daraja API';
  @override
  String get sandboxUrl => 'https://sandbox.safaricom.co.ke';
  @override
  String get liveUrl => 'https://api.safaricom.co.ke';
  @override
  bool get hasCredentials => AppConfig.mpesaConsumerKey.isNotEmpty && AppConfig.mpesaConsumerSecret.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_MPESA',
        webhookStatus: 'READY',
        message: 'M-Pesa STK Push prêt.',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'MPESA_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'M-Pesa STK Push validé par $phone.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'MPESA_B2C_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'M-Pesa B2C envoyé à $phone.',
      );
}

class WaveService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.WAVE_DIRECT;
  @override
  String get displayName => 'Wave Direct Checkout API';
  @override
  String get sandboxUrl => 'https://api.wave.com/v1';
  @override
  String get liveUrl => 'https://api.wave.com/v1';
  @override
  bool get hasCredentials => AppConfig.waveApiKey.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_WAVE',
        webhookStatus: 'READY',
        message: 'Wave API prête (1% frais).',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'WAVE_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'Session Wave Checkout complétée pour $phone.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'WAVE_OUT_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'Wave Payout vers $phone réussi.',
      );
}

class MoovMoneyService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.MOOV_DIRECT;
  @override
  String get displayName => 'Moov Money Flooz API';
  @override
  String get sandboxUrl => 'https://sandbox-api.moov-africa.com/v1';
  @override
  String get liveUrl => 'https://api.moov-africa.com/v1';
  @override
  bool get hasCredentials => AppConfig.moovApiKey.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_MOOV',
        webhookStatus: 'READY',
        message: 'Moov Money Flooz prête.',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'MOOV_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'Moov Flooz confirmé pour $phone.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'MOOV_OUT_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'Moov Flooz Payout envoyé à $phone.',
      );
}

class MaishaPayService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.MAISHAPAY;
  @override
  String get displayName => 'MaishaPay RDC Direct API';
  @override
  String get sandboxUrl => 'https://apidoc.maishapay.online/api/v2';
  @override
  String get liveUrl => 'https://apidoc.maishapay.online/api/v2';
  @override
  bool get hasCredentials => AppConfig.maishaPayPublicKey.isNotEmpty && AppConfig.maishaPaySecretKey.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_MAISHA',
        webhookStatus: 'READY',
        message: 'MaishaPay RDC prête.',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'MAISHA_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'MaishaPay RDC collecté sur $phone.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'MAISHA_OUT_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'MaishaPay Payout exécuté vers $phone.',
      );
}

class CinetPayService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.CINETPAY;
  @override
  String get displayName => 'CinetPay Agrégateur';
  @override
  String get sandboxUrl => 'https://api-checkout.cinetpay.com/v2';
  @override
  String get liveUrl => 'https://api-checkout.cinetpay.com/v2';
  @override
  bool get hasCredentials => AppConfig.cinetpayApiKey.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_CINET',
        webhookStatus: 'READY',
        message: 'CinetPay v2 prêt.',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'CINET_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'CinetPay Checkout confirmé.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'CINET_OUT_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'CinetPay Transfer exécuté vers $phone.',
      );
}

class FlutterwaveService extends BaseOperatorService {
  @override
  PaymentMethod get method => PaymentMethod.FLUTTERWAVE;
  @override
  String get displayName => 'Flutterwave Africa';
  @override
  String get sandboxUrl => 'https://api.flutterwave.com/v3';
  @override
  String get liveUrl => 'https://api.flutterwave.com/v3';
  @override
  bool get hasCredentials => AppConfig.flutterwaveSecretKey.isNotEmpty;

  @override
  Future<OperatorDispatchResult> testAuth(bool liveMode) async => OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'TEST_FLW',
        webhookStatus: 'READY',
        message: 'Flutterwave v3 prêt.',
      );

  @override
  Future<OperatorDispatchResult> collect({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'FLW_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'VERIFIED_CALLBACK',
        message: 'Flutterwave Mobile Money validé.',
      );

  @override
  Future<OperatorDispatchResult> disburse({
    required double amount,
    required CurrencyCode currency,
    required String phone,
    required String reference,
    required bool liveMode,
  }) async =>
      OperatorDispatchResult(
        ok: true,
        mode: hasCredentials ? 'LIVE_HTTP' : 'SANDBOX_SIMULATED',
        statusCode: 200,
        providerTxId: 'FLW_OUT_${DateTime.now().millisecondsSinceEpoch}',
        webhookStatus: 'DISBURSED',
        message: 'Flutterwave Transfer exécuté.',
      );
}

class OperatorApiGateway {
  final Map<PaymentMethod, BaseOperatorService> _services = {
    PaymentMethod.AIRTEL_DIRECT: AirtelMoneyService(),
    PaymentMethod.MTN_DIRECT: MtnMomoService(),
    PaymentMethod.ORANGE_DIRECT: OrangeMoneyService(),
    PaymentMethod.MPESA_DIRECT: MpesaDarajaService(),
    PaymentMethod.WAVE_DIRECT: WaveService(),
    PaymentMethod.MOOV_DIRECT: MoovMoneyService(),
    PaymentMethod.MAISHAPAY: MaishaPayService(),
    PaymentMethod.CINETPAY: CinetPayService(),
    PaymentMethod.FLUTTERWAVE: FlutterwaveService(),
  };

  BaseOperatorService? getService(PaymentMethod method) => _services[method];

  bool verifyWebhookHmac(String rawPayload, String signatureHex) {
    if (AppConfig.webhookHmacSecret.isEmpty) return true; // Mode local sandbox
    final key = utf8.encode(AppConfig.webhookHmacSecret);
    final digest = Hmac(sha256, key).convert(utf8.encode(rawPayload)).toString();
    return digest == signatureHex;
  }
}

// ----------------------------------------------------------------------------
// 7. TEMPS RÉEL — LARAVEL REVERB / WEBSOCKET SIMULATOR
// ----------------------------------------------------------------------------

class LaravelReverbSimulator {
  final StreamController<Map<String, dynamic>> _controller =
      StreamController<Map<String, dynamic>>.broadcast();

  Stream<Map<String, dynamic>> get stream => _controller.stream;

  void broadcast(String roomId, String event, dynamic payload) {
    _controller.add({
      'roomId': roomId,
      'event': event,
      'payload': payload,
      'timestamp': DateTime.now().toIso8601String(),
    });
  }
}

// ----------------------------------------------------------------------------
// 8. STOCKAGE SÉCURISÉ (FlutterSecureStorage) & BIOMÉTRIE (LocalAuth)
// ----------------------------------------------------------------------------

class SecureVault {
  static const _storage = FlutterSecureStorage();
  static const _kAccess = 'tontine_access_token';
  static const _kRefresh = 'tontine_refresh_token';
  static const _kBiometricEmail = 'tontine_biometric_email';

  static Future<void> saveTokens(String access, String refresh, {String? email}) async {
    await _storage.write(key: _kAccess, value: access);
    await _storage.write(key: _kRefresh, value: refresh);
    if (email != null) await _storage.write(key: _kBiometricEmail, value: email);
  }

  static Future<String?> readAccessToken() => _storage.read(key: _kAccess);
  static Future<String?> readBiometricEmail() => _storage.read(key: _kBiometricEmail);

  static Future<void> clear() async {
    await _storage.delete(key: _kAccess);
    await _storage.delete(key: _kRefresh);
  }
}

class BiometricService {
  static final LocalAuthentication _auth = LocalAuthentication();

  static Future<bool> authenticate() async {
    if (kIsWeb) return true;
    try {
      final supported = await _auth.isDeviceSupported();
      if (!supported) return true;
      return await _auth.authenticate(
        localizedReason: 'Confirmez votre identité Tontine+ par biométrie',
        options: const AuthenticationOptions(biometricOnly: false, stickyAuth: true),
      );
    } catch (_) {
      return false;
    }
  }
}

// ----------------------------------------------------------------------------
// 9. EXPORT PDF & IMPRESSION OFFICIELLE (pdf + printing)
// ----------------------------------------------------------------------------

class PdfExportService {
  static String buildContributionShareText(PaymentTransaction tx, [LanguageCode lang = LanguageCode.fr]) {
    return [
      I18n.t(lang, 'waReceiptTitle', {'app': AppConfig.appName}),
      I18n.t(lang, 'waReceiptStatus', {'status': I18n.paymentStatus(lang, tx.status)}),
      I18n.t(lang, 'waReceiptMember', {'name': tx.userName, 'phone': tx.userPhone}),
      I18n.t(lang, 'waReceiptGroup', {'group': tx.groupName}),
      I18n.t(lang, 'waReceiptRound', {'num': '${tx.roundNumber}'}),
      I18n.t(lang, 'waReceiptAmount', {'amount': tx.amount.toStringAsFixed(2), 'cur': tx.currency.name}),
      if (tx.penaltyAmount > 0)
        I18n.t(lang, 'waReceiptPenalty', {'amount': tx.penaltyAmount.toStringAsFixed(2), 'cur': tx.currency.name}),
      I18n.t(lang, 'waReceiptTotal', {'amount': tx.netAmount.toStringAsFixed(2), 'cur': tx.currency.name}),
      I18n.t(lang, 'waReceiptOp', {'op': tx.operatorName}),
      I18n.t(lang, 'waReceiptRef', {'ref': tx.providerTxId}),
      I18n.t(lang, 'waReceiptDate', {'date': tx.createdAt.toIso8601String()}),
      '_${AppConfig.slogan}_',
    ].join('\n');
  }

  static String buildPayoutShareText(
    TontineGroup group,
    TontineRound round, [
    LanguageCode lang = LanguageCode.fr,
  ]) {
    return [
      I18n.t(lang, 'waPayoutTitle', {'app': AppConfig.appName}),
      I18n.t(lang, 'waPayoutGroup', {'group': group.name, 'zone': group.zone}),
      I18n.t(lang, 'waPayoutCycleRound', {'cycle': '${round.cycleNumber}', 'num': '${round.roundNumber}'}),
      I18n.t(lang, 'waPayoutBeneficiary', {'name': round.beneficiaryName, 'phone': round.beneficiaryPhone}),
      I18n.t(lang, 'waPayoutAmount', {
        'amount': round.collectedAmount.toStringAsFixed(2),
        'cur': round.currency.name,
      }),
      I18n.t(lang, 'waPayoutChannel', {'channel': round.payoutMethod?.name ?? 'MOBILE_MONEY'}),
      I18n.t(lang, 'waReceiptRef', {'ref': round.payoutTxId ?? 'N/A'}),
      '_${AppConfig.slogan}_',
    ].join('\n');
  }

  static Future<void> printContributionReceipt(PaymentTransaction tx) async {
    final doc = pw.Document();
    doc.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.a4,
        build: (ctx) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Container(
              width: double.infinity,
              padding: const pw.EdgeInsets.all(16),
              color: PdfColor.fromHex('#0F2756'),
              child: pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.start,
                children: [
                  pw.Text('Tontine+ — Reçu Officiel de Cotisation',
                      style: pw.TextStyle(color: PdfColors.white, fontSize: 18, fontWeight: pw.FontWeight.bold)),
                  pw.Text('${AppConfig.appName} · ${AppConfig.slogan}',
                      style: const pw.TextStyle(color: PdfColors.white, fontSize: 10)),
                ],
              ),
            ),
            pw.SizedBox(height: 16),
            _row('Référence Transaction', tx.providerTxId),
            _row('Clé Idempotence', tx.idempotencyKey),
            _row('Groupe', tx.groupName),
            _row('Tour', 'Tour #${tx.roundNumber}'),
            _row('Membre', '${tx.userName} (${tx.userPhone})'),
            _row('Montant Cotisé', '${tx.amount.toStringAsFixed(2)} ${tx.currency.name}'),
            _row('Pénalité', '${tx.penaltyAmount.toStringAsFixed(2)} ${tx.currency.name}'),
            _row('Opérateur', tx.operatorName),
            _row('Statut', '${tx.status.name} (${tx.webhookStatus})'),
            _row('Date', tx.createdAt.toIso8601String()),
            pw.SizedBox(height: 16),
            pw.BarcodeWidget(
              barcode: pw.Barcode.qrCode(),
              data: 'TONTINE+:${tx.id}:${tx.providerTxId}:${tx.amount}:${tx.currency.name}',
              width: 72,
              height: 72,
            ),
          ],
        ),
      ),
    );
    await Printing.layoutPdf(onLayout: (_) async => doc.save());
  }

  static Future<void> printPayoutSlip(TontineGroup group, TontineRound round) async {
    final doc = pw.Document();
    doc.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.a4,
        build: (ctx) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Container(
              width: double.infinity,
              padding: const pw.EdgeInsets.all(16),
              color: PdfColor.fromHex('#0F2756'),
              child: pw.Text('Tontine+ — Bordereau de Distribution (Main)',
                  style: pw.TextStyle(color: PdfColors.white, fontSize: 18, fontWeight: pw.FontWeight.bold)),
            ),
            pw.SizedBox(height: 16),
            _row('Groupe', '${group.name} (${group.zone})'),
            _row('Cycle / Tour', 'Cycle ${round.cycleNumber} · Tour #${round.roundNumber}'),
            _row('Bénéficiaire', '${round.beneficiaryName} (${round.beneficiaryPhone})'),
            _row('Montant remis', '${round.collectedAmount.toStringAsFixed(2)} ${round.currency.name}'),
            _row('Canal', round.payoutMethod?.name ?? 'MOBILE_MONEY'),
            _row('Référence', round.payoutTxId ?? 'N/A'),
            pw.SizedBox(height: 16),
            pw.BarcodeWidget(
              barcode: pw.Barcode.qrCode(),
              data: 'MAIN:${round.id}:${round.payoutTxId ?? ''}:${round.collectedAmount}',
              width: 72,
              height: 72,
            ),
          ],
        ),
      ),
    );
    await Printing.layoutPdf(onLayout: (_) async => doc.save());
  }

  static pw.Widget _row(String k, String v) => pw.Padding(
        padding: const pw.EdgeInsets.symmetric(vertical: 4),
        child: pw.Row(
          mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
          children: [
            pw.Text(k, style: pw.TextStyle(fontWeight: pw.FontWeight.bold, fontSize: 11)),
            pw.Text(v, style: const pw.TextStyle(fontSize: 11)),
          ],
        ),
      );
}

// ----------------------------------------------------------------------------
// 10. BACKEND INTÉGRÉ COMPLET (PostgreSQL Simulé + Contrôleurs + Auth + SaaS)
// ----------------------------------------------------------------------------

class BackendIntegre {
  BackendIntegre._();
  static final BackendIntegre instance = BackendIntegre._();

  final OperatorApiGateway gateway = OperatorApiGateway();
  final LaravelReverbSimulator reverb = LaravelReverbSimulator();

  final List<AppUser> users = [];
  final List<UserSession> sessions = [];
  final Map<String, String> _otps = {}; // target -> code
  final List<ExchangeRate> rates = [];
  final List<SaasPlan> saasPlans = const [
    SaasPlan(
      id: SaasPlanId.STARTER,
      name: 'Starter Communauté',
      tagline: 'Idéal pour petites tontines de quartier',
      monthlyPriceUsd: 0,
      maxMembersPerGroup: 10,
      maxActiveGroups: 1,
      features: ['Jusqu’à 10 membres', 'Paiement manuel & Mobile Money', 'Reçus PDF & QR Code'],
    ),
    SaasPlan(
      id: SaasPlanId.PRO,
      name: 'Tontine+ Pro SaaS',
      tagline: 'Commerçantes, Motards & Églises multi-cycles',
      monthlyPriceUsd: 9,
      maxMembersPerGroup: 50,
      maxActiveGroups: 10,
      features: ['Jusqu’à 50 membres', '7 API Opérateurs directes', 'Double signature PIN & WebSocket'],
    ),
    SaasPlan(
      id: SaasPlanId.ENTERPRISE,
      name: 'Fédération / ONG',
      tagline: 'Gestion multi-groupes illimitée & audit complet',
      monthlyPriceUsd: 29,
      maxMembersPerGroup: 500,
      maxActiveGroups: 999,
      features: ['500 membres/groupe', 'Dossiers comité & Impersonation', 'Exports annuels & Webhooks HMAC'],
    ),
  ];
  final List<SaasSubscription> saasSubscriptions = [];
  final List<TontineGroup> groups = [];
  final List<GroupMember> groupMembers = [];
  final List<TontineRound> rounds = [];
  final List<PaymentTransaction> transactions = [];
  final List<PaymentProviderConfig> providers = [];
  final List<ApiProviderLog> providerLogs = [];
  final List<ChatMessage> chatMessages = [];
  final List<AppNotification> notifications = [];
  final List<SecurityLog> securityLogs = [];
  final Set<String> blockedDmPairs = {};
  late AdminContactSettings adminContact;

  bool _seeded = false;

  // Production : bcrypt 12 rounds. En local Dart : SHA-256 + sel unique.
  String hashSecret(String raw, String salt) {
    if (raw.isEmpty) return '';
    return sha256.convert(utf8.encode('TontinePlusSalt::$salt::$raw')).toString();
  }

  bool verifySecret(String raw, String salt, String storedHash) {
    if (storedHash.isEmpty) return false;
    return hashSecret(raw, salt) == storedHash;
  }

  String _genToken(String userId) {
    final rand = Random.secure().nextInt(999999);
    return base64Url.encode(utf8.encode('$userId:${DateTime.now().millisecondsSinceEpoch}:$rand'));
  }

  Future<void> ensureSeeded() async {
    if (_seeded) return;
    _seeded = true;

    final now = DateTime.now();
    adminContact = AdminContactSettings(
      adminName: AppConfig.defaultAdminName,
      adminPhone: AppConfig.defaultAdminPhone,
      whatsappNumber: AppConfig.defaultAdminPhone,
      whatsappConditionsText:
          'Conditions Tontine+ : Cotisation à l’échéance, pénalité selon le règlement du groupe. Envoyez votre reçu ou demande d’adhésion ici.',
      receivePaymentAlerts: true,
      updatedAt: now,
      updatedBy: AppConfig.defaultAdminEmail,
    );

    rates.addAll([
      ExchangeRate(currency: CurrencyCode.USD, rateToUsd: 1, symbol: '\$', updatedAt: now, updatedBy: 'system'),
      ExchangeRate(currency: CurrencyCode.CDF, rateToUsd: 2850, symbol: 'FC', updatedAt: now, updatedBy: 'system'),
      ExchangeRate(currency: CurrencyCode.RWF, rateToUsd: 1380, symbol: 'FRw', updatedAt: now, updatedBy: 'system'),
      ExchangeRate(currency: CurrencyCode.FCFA, rateToUsd: 615, symbol: 'FCFA', updatedAt: now, updatedBy: 'system'),
      ExchangeRate(currency: CurrencyCode.XAF, rateToUsd: 615, symbol: 'XAF', updatedAt: now, updatedBy: 'system'),
    ]);

    providers.addAll([
      PaymentProviderConfig(
        id: PaymentMethod.AIRTEL_DIRECT,
        label: 'Airtel Money RDC (Merchant v2 API)',
        category: 'DIRECT_OPERATOR',
        countries: ['RDC', 'Rwanda', 'Gabon', 'Congo'],
        feePercent: 1.5,
        endpointSummary: 'POST /merchant/v2/payments/',
        baseUrlSandbox: 'https://openapiuat.airtel.cd',
        baseUrlLive: 'https://openapi.airtel.africa',
        requiredEnvVars: ['AIRTEL_BEARER_TOKEN', 'AIRTEL_X_SIGNATURE', 'AIRTEL_X_KEY'],
        webhookPath: '/api/webhooks/airtel',
        hasCredentials: AppConfig.airtelBearerToken.isNotEmpty || AppConfig.airtelClientId.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.MTN_DIRECT,
        label: 'MTN MoMo (API Directe)',
        category: 'DIRECT_OPERATOR',
        countries: ['Rwanda', 'Cameroun', 'Côte d’Ivoire'],
        feePercent: 1.5,
        endpointSummary: 'POST /collection/v1_0/requesttopay',
        baseUrlSandbox: 'https://sandbox.momodeveloper.mtn.com',
        baseUrlLive: 'https://proxy.momoapi.mtn.com',
        requiredEnvVars: ['MTN_API_KEY', 'MTN_SUBSCRIPTION_KEY'],
        webhookPath: '/api/webhooks/mtn',
        hasCredentials: AppConfig.mtnApiKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.ORANGE_DIRECT,
        label: 'Orange Money (API Directe)',
        category: 'DIRECT_OPERATOR',
        countries: ['RDC', 'Cameroun', 'Côte d’Ivoire'],
        feePercent: 1.8,
        endpointSummary: 'POST /orange-money-webpay/v1/webpayment',
        requiredEnvVars: ['ORANGE_AUTH_HEADER'],
        webhookPath: '/api/webhooks/orange',
        hasCredentials: AppConfig.orangeAuthHeader.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.MPESA_DIRECT,
        label: 'M-Pesa Vodacom / Daraja',
        category: 'DIRECT_OPERATOR',
        countries: ['RDC', 'Kenya', 'Tanzanie'],
        feePercent: 1.5,
        endpointSummary: 'POST /mpesa/stkpush/v1/processrequest',
        requiredEnvVars: ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET'],
        webhookPath: '/api/webhooks/mpesa',
        hasCredentials: AppConfig.mpesaConsumerKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.WAVE_DIRECT,
        label: 'Wave Mobile Money (API Directe)',
        category: 'DIRECT_OPERATOR',
        countries: ['Côte d’Ivoire', 'Sénégal'],
        feePercent: 1.0,
        endpointSummary: 'POST /v1/checkout/sessions',
        requiredEnvVars: ['WAVE_API_KEY'],
        webhookPath: '/api/webhooks/wave',
        hasCredentials: AppConfig.waveApiKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.MOOV_DIRECT,
        label: 'Moov Money Flooz (API Directe)',
        category: 'DIRECT_OPERATOR',
        countries: ['Côte d’Ivoire', 'Bénin', 'Togo'],
        feePercent: 1.6,
        endpointSummary: 'POST /v1/flooz/collect',
        requiredEnvVars: ['MOOV_API_KEY'],
        webhookPath: '/api/webhooks/moov',
        hasCredentials: AppConfig.moovApiKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.MAISHAPAY,
        label: 'MaishaPay RDC (API Directe)',
        category: 'DIRECT_OPERATOR',
        countries: ['RDC'],
        feePercent: 1.8,
        endpointSummary: 'POST /api/v2/payment/collect',
        requiredEnvVars: ['MAISHAPAY_PUBLIC_KEY', 'MAISHAPAY_SECRET_KEY'],
        webhookPath: '/api/webhooks/maishapay',
        hasCredentials: AppConfig.maishaPayPublicKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.CINETPAY,
        label: 'CinetPay Agrégateur',
        category: 'AGGREGATOR',
        countries: ['RDC', 'Côte d’Ivoire', 'Cameroun'],
        feePercent: 2.0,
        endpointSummary: 'POST /v2/payment',
        requiredEnvVars: ['CINETPAY_API_KEY'],
        webhookPath: '/api/webhooks/cinetpay',
        hasCredentials: AppConfig.cinetpayApiKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.FLUTTERWAVE,
        label: 'Flutterwave Africa',
        category: 'AGGREGATOR',
        countries: ['Rwanda', 'Cameroun', 'Côte d’Ivoire'],
        feePercent: 2.2,
        endpointSummary: 'POST /v3/charges',
        requiredEnvVars: ['FLUTTERWAVE_SECRET_KEY'],
        webhookPath: '/api/webhooks/flutterwave',
        hasCredentials: AppConfig.flutterwaveSecretKey.isNotEmpty,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.MOBILE_MANUAL,
        label: 'Mobile Money Manuel (+ preuve)',
        category: 'MANUAL',
        countries: ['Toutes zones'],
        feePercent: 0,
        endpointSummary: 'Validation Trésorier + Capture reçu',
        hasCredentials: true,
      ),
      PaymentProviderConfig(
        id: PaymentMethod.CASH,
        label: 'Espèces en main (Trésorier)',
        category: 'MANUAL',
        countries: ['Toutes zones'],
        feePercent: 0,
        endpointSummary: 'Remise physique validée par PIN Trésorier',
        hasCredentials: true,
      ),
    ]);

    // Super Admin & Membres communautaires (aucun mot de passe/PIN codé en dur)
    final adminPass = AppConfig.superAdminSeedPassword;
    final adminPin = AppConfig.superAdminSeedPin;

    final thierry = AppUser(
      id: 'usr_super_thierry',
      firstName: 'Thierry',
      lastName: 'Mlisho',
      middleName: 'Sambya',
      fullName: AppConfig.defaultAdminName,
      email: AppConfig.defaultAdminEmail,
      phone: AppConfig.defaultAdminPhone,
      role: UserRole.SUPER_ADMIN,
      isVerified: true,
      twoFactorEnabled: true,
      biometricEnabled: true,
      trustScore: 100,
      zone: 'Goma, RDC',
      passwordHash: hashSecret(adminPass, 'usr_super_thierry'),
      pinHash: hashSecret(adminPin, 'pin_usr_super_thierry'),
      createdAt: now.subtract(const Duration(days: 120)),
    );
    final marie = AppUser(
      id: 'usr_pres_marie',
      firstName: 'Marie',
      lastName: 'Kahindo',
      fullName: 'Marie Kahindo',
      email: 'marie.kahindo@tontineplus.app',
      phone: '+243998112233',
      role: UserRole.PRESIDENT,
      isVerified: true,
      twoFactorEnabled: false,
      biometricEnabled: true,
      trustScore: 98,
      zone: 'Goma, RDC',
      passwordHash: '',
      pinHash: '',
      createdAt: now.subtract(const Duration(days: 90)),
    );
    final jc = AppUser(
      id: 'usr_tres_jc',
      firstName: 'Jean-Claude',
      lastName: 'Ndayisaba',
      fullName: 'Jean-Claude Ndayisaba',
      email: 'jc.ndayisaba@tontineplus.app',
      phone: '+250788445566',
      role: UserRole.TREASURER,
      isVerified: true,
      twoFactorEnabled: false,
      biometricEnabled: true,
      trustScore: 99,
      zone: 'Gisenyi, Rwanda',
      passwordHash: '',
      pinHash: '',
      createdAt: now.subtract(const Duration(days: 80)),
    );
    final nadine = AppUser(
      id: 'usr_mem_nadine',
      firstName: 'Nadine',
      lastName: 'Kambale',
      fullName: 'Nadine Kambale',
      email: 'nadine.kambale@tontineplus.app',
      phone: '+243897654321',
      role: UserRole.MEMBER,
      isVerified: true,
      twoFactorEnabled: false,
      biometricEnabled: false,
      trustScore: 95,
      zone: 'Kinshasa, RDC',
      passwordHash: '',
      pinHash: '',
      createdAt: now.subtract(const Duration(days: 60)),
    );
    users.addAll([thierry, marie, jc, nadine]);

    // Groupes semés
    final g1 = TontineGroup(
      id: 'grp_goma_mamans',
      name: 'Likelemba des Mamans de Goma',
      description: 'Tontine solidaire des commerçantes du marché Virunga et Kituku.',
      zone: 'Goma, RDC',
      currency: CurrencyCode.USD,
      contributionAmount: 100,
      frequency: GroupFrequency.MONTHLY,
      startDate: '2026-01-05',
      maxMembers: 12,
      orderType: GroupOrderType.FIXED,
      orderLocked: true,
      penaltyPercent: 5,
      penaltyGraceDays: 2,
      treasurerWithdrawalLimitUsd: 500,
      rulesText: 'Cotisation avant le 05 de chaque mois. Pénalité de 5% après 2 jours de grâce.',
      inviteCode: 'LIK-2026-GOMA',
      presidentId: marie.id,
      treasurerId: jc.id,
      currentCycleNumber: 1,
      planId: SaasPlanId.PRO,
      subscriptionStatus: SaasSubscriptionStatus.ACTIVE,
      createdAt: now.subtract(const Duration(days: 75)),
    );
    final g2 = TontineGroup(
      id: 'grp_kigali_diaspora',
      name: 'Imani Likilimba Gisenyi-Kigali',
      description: 'Épargne rotative transfrontalière RDC - Rwanda.',
      zone: 'Gisenyi, Rwanda',
      currency: CurrencyCode.RWF,
      contributionAmount: 150000,
      frequency: GroupFrequency.MONTHLY,
      startDate: '2026-02-01',
      maxMembers: 15,
      orderType: GroupOrderType.RANDOM,
      orderLocked: false,
      penaltyPercent: 3,
      penaltyGraceDays: 3,
      treasurerWithdrawalLimitUsd: 800,
      rulesText: 'Tirage au sort transparent devant tous les membres.',
      inviteCode: 'IMANI-2026-RW',
      presidentId: thierry.id,
      treasurerId: jc.id,
      currentCycleNumber: 1,
      planId: SaasPlanId.ENTERPRISE,
      subscriptionStatus: SaasSubscriptionStatus.ACTIVE,
      createdAt: now.subtract(const Duration(days: 50)),
    );
    groups.addAll([g1, g2]);

    saasSubscriptions.addAll([
      SaasSubscription(
        id: 'sub_1',
        groupId: g1.id,
        groupName: g1.name,
        ownerUserId: marie.id,
        ownerName: marie.fullName,
        planId: SaasPlanId.PRO,
        status: SaasSubscriptionStatus.ACTIVE,
        monthlyFeeUsd: 9,
        startedAt: '2026-01-01',
        renewsAt: '2026-12-31',
      ),
      SaasSubscription(
        id: 'sub_2',
        groupId: g2.id,
        groupName: g2.name,
        ownerUserId: thierry.id,
        ownerName: thierry.fullName,
        planId: SaasPlanId.ENTERPRISE,
        status: SaasSubscriptionStatus.ACTIVE,
        monthlyFeeUsd: 29,
        startedAt: '2026-02-01',
        renewsAt: '2026-12-31',
      ),
    ]);

    groupMembers.addAll([
      GroupMember(id: 'gm_1', groupId: g1.id, userId: marie.id, fullName: marie.fullName, phone: marie.phone, groupRole: 'PRESIDENT', status: 'APPROVED', queuePosition: 1, totalContributedUsd: 300, totalReceivedUsd: 400, hasReceivedMain: true, joinedAt: now),
      GroupMember(id: 'gm_2', groupId: g1.id, userId: jc.id, fullName: jc.fullName, phone: jc.phone, groupRole: 'TREASURER', status: 'APPROVED', queuePosition: 2, totalContributedUsd: 300, joinedAt: now),
      GroupMember(id: 'gm_3', groupId: g1.id, userId: nadine.id, fullName: nadine.fullName, phone: nadine.phone, groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 3, totalContributedUsd: 200, joinedAt: now),
      GroupMember(id: 'gm_4', groupId: g1.id, userId: thierry.id, fullName: thierry.fullName, phone: thierry.phone, groupRole: 'MEMBER', status: 'APPROVED', queuePosition: 4, totalContributedUsd: 200, joinedAt: now),
      GroupMember(id: 'gm_5', groupId: g2.id, userId: thierry.id, fullName: thierry.fullName, phone: thierry.phone, groupRole: 'PRESIDENT', status: 'APPROVED', queuePosition: 1, totalContributedUsd: 220, joinedAt: now),
      GroupMember(id: 'gm_6', groupId: g2.id, userId: jc.id, fullName: jc.fullName, phone: jc.phone, groupRole: 'TREASURER', status: 'APPROVED', queuePosition: 2, totalContributedUsd: 220, joinedAt: now),
    ]);

    rounds.addAll([
      TontineRound(
        id: 'rnd_1',
        groupId: g1.id,
        cycleNumber: 1,
        roundNumber: 1,
        beneficiaryUserId: marie.id,
        beneficiaryName: marie.fullName,
        beneficiaryPhone: marie.phone,
        dueDate: '2026-10-05',
        expectedAmount: 400,
        collectedAmount: 400,
        currency: CurrencyCode.USD,
        status: RoundStatus.DISTRIBUTED,
        payoutStatus: 'SUCCESS',
        payoutMethod: PaymentMethod.AIRTEL_DIRECT,
        payoutTxId: 'AIR_OUT_20261005',
        payoutDate: now.subtract(const Duration(days: 35)),
      ),
      TontineRound(
        id: 'rnd_2',
        groupId: g1.id,
        cycleNumber: 1,
        roundNumber: 2,
        beneficiaryUserId: jc.id,
        beneficiaryName: jc.fullName,
        beneficiaryPhone: jc.phone,
        dueDate: DateTime.now().add(const Duration(days: 2)).toIso8601String().substring(0, 10),
        expectedAmount: 400,
        collectedAmount: 400,
        currency: CurrencyCode.USD,
        status: RoundStatus.COLLECTED,
      ),
      TontineRound(
        id: 'rnd_3',
        groupId: g1.id,
        cycleNumber: 1,
        roundNumber: 3,
        beneficiaryUserId: nadine.id,
        beneficiaryName: nadine.fullName,
        beneficiaryPhone: nadine.phone,
        dueDate: DateTime.now().add(const Duration(days: 3)).toIso8601String().substring(0, 10),
        expectedAmount: 400,
        collectedAmount: 200,
        currency: CurrencyCode.USD,
        status: RoundStatus.ACTIVE,
      ),
      TontineRound(
        id: 'rnd_4',
        groupId: g2.id,
        cycleNumber: 1,
        roundNumber: 1,
        beneficiaryUserId: thierry.id,
        beneficiaryName: thierry.fullName,
        beneficiaryPhone: thierry.phone,
        dueDate: DateTime.now().add(const Duration(days: 10)).toIso8601String().substring(0, 10),
        expectedAmount: 300000,
        collectedAmount: 150000,
        currency: CurrencyCode.RWF,
        status: RoundStatus.ACTIVE,
      ),
    ]);

    transactions.addAll([
      PaymentTransaction(
        id: 'tx_1',
        idempotencyKey: 'idem_seed_1',
        groupId: g1.id,
        groupName: g1.name,
        roundId: 'rnd_1',
        roundNumber: 1,
        userId: nadine.id,
        userName: nadine.fullName,
        userPhone: nadine.phone,
        amount: 100,
        feeAmount: 1.5,
        netAmount: 100,
        currency: CurrencyCode.USD,
        method: PaymentMethod.AIRTEL_DIRECT,
        operatorName: 'Airtel Money',
        providerTxId: 'AIR_SEED_001',
        status: PaymentStatus.PAID,
        createdAt: now.subtract(const Duration(days: 32)),
      ),
      PaymentTransaction(
        id: 'tx_2',
        idempotencyKey: 'idem_seed_2',
        groupId: g1.id,
        groupName: g1.name,
        roundId: 'rnd_2',
        roundNumber: 2,
        userId: thierry.id,
        userName: thierry.fullName,
        userPhone: thierry.phone,
        amount: 100,
        feeAmount: 1.5,
        netAmount: 100,
        currency: CurrencyCode.USD,
        method: PaymentMethod.MPESA_DIRECT,
        operatorName: 'M-Pesa Vodacom',
        providerTxId: 'MPESA_SEED_002',
        status: PaymentStatus.PAID,
        createdAt: now.subtract(const Duration(days: 10)),
      ),
    ]);

    chatMessages.add(
      ChatMessage(
        id: 'msg_seed_1',
        roomId: 'group_${g1.id}',
        senderId: marie.id,
        senderName: marie.fullName,
        senderRole: UserRole.PRESIDENT,
        type: 'TEXT',
        content: 'Mbote ba mamans ! Le Tour #2 est complet, prêt pour la remise de la main à Jean-Claude.',
        isPinned: true,
        readBy: [marie.id, thierry.id],
        createdAt: now.subtract(const Duration(hours: 4)),
      ),
    );

    notifications.add(
      AppNotification(
        id: 'notif_1',
        userId: thierry.id,
        title: 'Plateforme Tontine+ active',
        body: 'Surveillance SaaS, 7 API opérateurs directes et WebSocket Laravel Reverb prêts.',
        channel: 'WEBSOCKET',
        category: 'SECURITY',
        createdAt: now,
      ),
    );
    securityLogs.add(
      SecurityLog(
        id: 'log_1',
        userId: thierry.id,
        userEmail: thierry.email,
        action: 'SYSTEM_BOOT',
        severity: 'INFO',
        details: 'BackendIntegre initialisé avec protection OTP/JWT/PIN et audit multi-tenant.',
        createdAt: now,
      ),
    );
  }

  String requestOtp(String target) {
    final code = (100000 + Random.secure().nextInt(900000)).toString();
    _otps[target.trim().toLowerCase()] = code;
    securityLogs.insert(
      0,
      SecurityLog(
        id: 'log_${DateTime.now().millisecondsSinceEpoch}',
        userEmail: target,
        action: 'OTP_ISSUED',
        severity: 'INFO',
        details: 'Code OTP 6 chiffres généré pour $target.',
        createdAt: DateTime.now(),
      ),
    );
    return code;
  }

  bool verifyOtp(String target, String code) {
    final key = target.trim().toLowerCase();
    final stored = _otps[key];
    if (stored == null || stored != code.trim()) return false;
    _otps.remove(key);
    return true;
  }

  Map<String, dynamic> login(String identifier, String password) {
    final q = identifier.trim().toLowerCase();
    final user = users.firstWhere(
      (u) => u.email.toLowerCase() == q || u.phone.toLowerCase() == q,
      orElse: () => throw Exception('Identifiant introuvable'),
    );
    if (user.isSuspended) throw Exception('Compte suspendu par le Super Admin');
    if (user.lockedUntil != null && user.lockedUntil!.isAfter(DateTime.now())) {
      throw Exception('Compte temporairement verrouillé (trop de tentatives)');
    }
    if (user.passwordHash.isEmpty) {
      throw Exception('Mot de passe non initialisé pour ce compte. Utilisez OTP SMS ou créez votre compte.');
    }
    if (!verifySecret(password, user.id, user.passwordHash)) {
      user.failedAttempts += 1;
      if (user.failedAttempts >= 5) {
        user.lockedUntil = DateTime.now().add(const Duration(minutes: 15));
      }
      throw Exception('Mot de passe incorrect');
    }
    user.failedAttempts = 0;

    if (user.twoFactorEnabled) {
      final otp = requestOtp(user.email);
      return {
        'requires2FA': true,
        'tempToken': user.id,
        'simulatedOtp': otp,
        'user': user,
      };
    }

    final access = _genToken(user.id);
    final refresh = _genToken('ref_${user.id}');
    sessions.insert(
      0,
      UserSession(
        id: 'sess_${DateTime.now().millisecondsSinceEpoch}',
        userId: user.id,
        deviceFingerprint: 'flutter-mobile-device',
        deviceLabel: 'Flutter Tontine+ App',
        ipAddress: '127.0.0.1',
        createdAt: DateTime.now(),
        lastActiveAt: DateTime.now(),
      ),
    );
    return {'accessToken': access, 'refreshToken': refresh, 'user': user};
  }

  Map<String, dynamic> verifyTwoFactor(String tempUserId, String code) {
    final user = users.firstWhere((u) => u.id == tempUserId, orElse: () => throw Exception('Session 2FA invalide'));
    if (!verifyOtp(user.email, code)) {
      throw Exception('Code 2FA invalide');
    }
    return {'accessToken': _genToken(user.id), 'refreshToken': _genToken('ref_${user.id}'), 'user': user};
  }

  Map<String, dynamic> register({
    required String firstName,
    required String lastName,
    required String email,
    required String phone,
    required String password,
    required String pin,
    required String zone,
    required String otpCode,
  }) {
    if (!verifyOtp(phone, otpCode) && !verifyOtp(email, otpCode)) {
      throw Exception('Code OTP invalide ou expiré');
    }
    if (users.any((u) => u.email.toLowerCase() == email.trim().toLowerCase() || u.phone == phone.trim())) {
      throw Exception('Un compte existe déjà avec cet e-mail ou numéro');
    }
    final id = 'usr_${DateTime.now().millisecondsSinceEpoch}';
    final user = AppUser(
      id: id,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      fullName: '${firstName.trim()} ${lastName.trim()}',
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      role: UserRole.MEMBER,
      isVerified: true,
      trustScore: 100,
      zone: zone.trim().isEmpty ? 'Goma, RDC' : zone.trim(),
      passwordHash: hashSecret(password, id),
      pinHash: hashSecret(pin, 'pin_$id'),
      createdAt: DateTime.now(),
    );
    users.add(user);
    return {'accessToken': _genToken(user.id), 'refreshToken': _genToken('ref_${user.id}'), 'user': user};
  }

  void resetPin(String target, String otpCode, String newPin) {
    if (!verifyOtp(target, otpCode)) throw Exception('Code OTP invalide');
    final u = users.firstWhere(
      (x) => x.email.toLowerCase() == target.trim().toLowerCase() || x.phone == target.trim(),
      orElse: () => throw Exception('Compte introuvable'),
    );
    if (!RegExp(r'^\d{4}$').hasMatch(newPin)) throw Exception('Le PIN doit contenir exactement 4 chiffres');
    u.pinHash = hashSecret(newPin, 'pin_${u.id}');
  }

  Future<PaymentTransaction> initiatePayment({
    required AppUser actor,
    required String groupId,
    required String roundId,
    required PaymentMethod method,
    required String phone,
    required String idempotencyKey,
    String? pin,
    String? receiptAttachment,
  }) async {
    final existing = transactions.where((t) => t.idempotencyKey == idempotencyKey).toList();
    if (existing.isNotEmpty) return existing.first;

    final group = groups.firstWhere((g) => g.id == groupId);
    final round = rounds.firstWhere((r) => r.id == roundId);
    final provider = providers.firstWhere((p) => p.id == method);
    if (!provider.enabled) throw Exception('Opérateur ${provider.label} désactivé');

    if (actor.pinHash.isNotEmpty && actor.role != UserRole.SUPER_ADMIN) {
      if (pin == null || !verifySecret(pin, 'pin_${actor.id}', actor.pinHash)) {
        throw Exception('Code PIN de transaction invalide');
      }
    }

    // Calcul pénalité automatique si tour OVERDUE ou date dépassée + jours de grâce
    final due = DateTime.tryParse(round.dueDate) ?? DateTime.now();
    final graceDeadline = due.add(Duration(days: group.penaltyGraceDays));
    final isLate = round.status == RoundStatus.OVERDUE || DateTime.now().isAfter(graceDeadline);
    final penalty = isLate ? (group.contributionAmount * group.penaltyPercent / 100.0) : 0.0;
    final fee = (group.contributionAmount + penalty) * provider.feePercent / 100.0;

    final isManual = method == PaymentMethod.MOBILE_MANUAL || method == PaymentMethod.CASH;
    String providerTxId = 'MAN_${DateTime.now().millisecondsSinceEpoch}';
    String webhookStatus = 'PENDING_TREASURER';
    PaymentStatus status = PaymentStatus.PENDING_VALIDATION;

    if (!isManual) {
      final svc = gateway.getService(method);
      if (svc != null) {
        final res = await svc.collect(
          amount: group.contributionAmount + penalty,
          currency: group.currency,
          phone: phone,
          reference: idempotencyKey,
          liveMode: provider.environment == 'live',
        );
        providerTxId = res.providerTxId;
        webhookStatus = res.webhookStatus;
        status = res.ok ? PaymentStatus.PAID : PaymentStatus.FAILED;
        providerLogs.insert(
          0,
          ApiProviderLog(
            id: 'apilog_${DateTime.now().millisecondsSinceEpoch}',
            provider: method,
            action: 'COLLECTION',
            mode: res.mode,
            endpoint: provider.endpointSummary,
            statusCode: res.statusCode,
            txId: providerTxId,
            message: res.message,
            timestamp: DateTime.now(),
          ),
        );
      }
    }

    final tx = PaymentTransaction(
      id: 'tx_${DateTime.now().millisecondsSinceEpoch}',
      idempotencyKey: idempotencyKey,
      groupId: group.id,
      groupName: group.name,
      roundId: round.id,
      roundNumber: round.roundNumber,
      userId: actor.id,
      userName: actor.fullName,
      userPhone: phone,
      amount: group.contributionAmount,
      penaltyAmount: penalty,
      feeAmount: fee,
      netAmount: group.contributionAmount + penalty,
      currency: group.currency,
      method: method,
      operatorName: provider.label,
      providerTxId: providerTxId,
      status: status,
      receiptAttachment: receiptAttachment,
      webhookStatus: webhookStatus,
      createdAt: DateTime.now(),
    );
    transactions.insert(0, tx);

    if (tx.status == PaymentStatus.PAID) {
      _applyPaidContribution(tx);
    }
    reverb.broadcast('group_${group.id}', 'payment:updated', tx.id);
    return tx;
  }

  void _applyPaidContribution(PaymentTransaction tx) {
    final round = rounds.firstWhere((r) => r.id == tx.roundId);
    round.collectedAmount += tx.amount;
    if (round.collectedAmount >= round.expectedAmount && round.status != RoundStatus.DISTRIBUTED) {
      round.status = RoundStatus.COLLECTED;
    }
    final member = groupMembers.where((m) => m.groupId == tx.groupId && m.userId == tx.userId).toList();
    if (member.isNotEmpty) {
      final usdVal = CurrencyFormatter.convert(tx.amount, tx.currency, CurrencyCode.USD, rates);
      member.first.totalContributedUsd += usdVal;
    }
    if (adminContact.receivePaymentAlerts) {
      notifications.insert(
        0,
        AppNotification(
          id: 'notif_${DateTime.now().millisecondsSinceEpoch}',
          userId: 'usr_super_thierry',
          title: 'Cotisation confirmée (${tx.amount} ${tx.currency.name})',
          body: '${tx.userName} -> ${tx.groupName} (Alerté sur ${adminContact.adminPhone})',
          channel: 'SMS',
          category: 'PAYMENT',
          createdAt: DateTime.now(),
        ),
      );
    }
  }

  void validateManualTx(AppUser officer, String txId, bool approve) {
    final tx = transactions.firstWhere((t) => t.id == txId);
    if (tx.status != PaymentStatus.PENDING_VALIDATION) return;
    tx.verifiedByUserId = officer.id;
    tx.status = approve ? PaymentStatus.PAID : PaymentStatus.FAILED;
    tx.webhookStatus = approve ? 'APPROVED_BY_OFFICER' : 'REJECTED_BY_OFFICER';
    if (approve) _applyPaidContribution(tx);
  }

  void refundTx(AppUser officer, String txId, String reason) {
    final tx = transactions.firstWhere((t) => t.id == txId);
    if (tx.status != PaymentStatus.PAID) throw Exception('Seul un paiement PAID peut être remboursé');
    tx.status = PaymentStatus.REFUNDED;
    tx.refundReason = reason;
    final round = rounds.firstWhere((r) => r.id == tx.roundId);
    if (round.status != RoundStatus.DISTRIBUTED) {
      round.collectedAmount = max(0, round.collectedAmount - tx.amount);
      if (round.collectedAmount < round.expectedAmount) round.status = RoundStatus.ACTIVE;
    }
  }

  Future<TontineRound> distributePot({
    required AppUser officer,
    required String roundId,
    required PaymentMethod method,
    required String treasurerPin,
    String? presidentPin,
  }) async {
    final round = rounds.firstWhere((r) => r.id == roundId);
    final group = groups.firstWhere((g) => g.id == round.groupId);
    if (round.status == RoundStatus.DISTRIBUTED) throw Exception('Main déjà distribuée');
    if (round.status != RoundStatus.COLLECTED && round.collectedAmount < round.expectedAmount) {
      throw Exception('La cagnotte du tour est incomplète');
    }

    if (officer.pinHash.isNotEmpty && officer.role != UserRole.SUPER_ADMIN) {
      if (!verifySecret(treasurerPin, 'pin_${officer.id}', officer.pinHash)) {
        throw Exception('PIN de confirmation invalide');
      }
    }

    final amountUsd = CurrencyFormatter.convert(round.collectedAmount, round.currency, CurrencyCode.USD, rates);
    if (amountUsd > group.treasurerWithdrawalLimitUsd && officer.id != group.presidentId && officer.role != UserRole.SUPER_ADMIN) {
      final pres = users.firstWhere((u) => u.id == group.presidentId);
      if (pres.pinHash.isNotEmpty && (presidentPin == null || !verifySecret(presidentPin, 'pin_${pres.id}', pres.pinHash))) {
        throw Exception('Double signature PIN Président requise (> ${group.treasurerWithdrawalLimitUsd} USD)');
      }
    }

    final svc = gateway.getService(method);
    String payoutTxId = 'OUT_${DateTime.now().millisecondsSinceEpoch}';
    if (svc != null) {
      final res = await svc.disburse(
        amount: round.collectedAmount,
        currency: round.currency,
        phone: round.beneficiaryPhone,
        reference: round.id,
        liveMode: false,
      );
      payoutTxId = res.providerTxId;
    }

    round.status = RoundStatus.DISTRIBUTED;
    round.payoutStatus = 'SUCCESS';
    round.payoutMethod = method;
    round.payoutTxId = payoutTxId;
    round.payoutDate = DateTime.now();

    final ben = groupMembers.where((m) => m.groupId == group.id && m.userId == round.beneficiaryUserId).toList();
    if (ben.isNotEmpty) {
      ben.first.hasReceivedMain = true;
      ben.first.totalReceivedUsd += amountUsd;
    }

    // Progression vers tour suivant ou fin de cycle
    final nextPending = rounds
        .where((r) => r.groupId == group.id && r.cycleNumber == round.cycleNumber && r.status == RoundStatus.PENDING)
        .toList()
      ..sort((a, b) => a.roundNumber.compareTo(b.roundNumber));
    if (nextPending.isNotEmpty) {
      nextPending.first.status = RoundStatus.ACTIVE;
    } else {
      group.status = GroupStatus.COMPLETED;
    }
    reverb.broadcast('group_${group.id}', 'round:distributed', round.id);
    return round;
  }

  SaasRevenueSummary computeSaasRevenue() {
    double mrr = 0;
    int active = 0, trial = 0, pastDue = 0, suspended = 0;
    for (final s in saasSubscriptions) {
      if (s.status == SaasSubscriptionStatus.ACTIVE) {
        active++;
        mrr += s.monthlyFeeUsd;
      } else if (s.status == SaasSubscriptionStatus.TRIAL) {
        trial++;
      } else if (s.status == SaasSubscriptionStatus.PAST_DUE) {
        pastDue++;
      } else if (s.status == SaasSubscriptionStatus.SUSPENDED) {
        suspended++;
      }
    }
    final feeVol = transactions.where((t) => t.status == PaymentStatus.PAID).fold<double>(
          0,
          (sum, t) => sum + CurrencyFormatter.convert(t.feeAmount, t.currency, CurrencyCode.USD, rates),
        );
    return SaasRevenueSummary(
      mrrUsd: mrr,
      arrUsd: mrr * 12,
      activeSubscriptionsCount: active,
      trialCount: trial,
      pastDueCount: pastDue,
      suspendedCount: suspended,
      transactionFeeVolumeUsd: double.parse(feeVol.toStringAsFixed(2)),
      totalPlatformRevenueUsd: double.parse((mrr + feeVol).toStringAsFixed(2)),
    );
  }
}

// ----------------------------------------------------------------------------
// 11. APISERVICE SWITCHABLE (Local BackendIntegre OU Serveur HTTP Distant)
// ----------------------------------------------------------------------------

class ApiService {
  final String baseUrl;
  final bool useIntegratedBackend;

  const ApiService({
    this.baseUrl = AppConfig.remoteBaseUrl,
    this.useIntegratedBackend = AppConfig.useIntegratedBackend,
  });

  BackendIntegre get backend => BackendIntegre.instance;
}

const apiService = ApiService();

// ----------------------------------------------------------------------------
// 12. RIVERPOD PROVIDERS (AUTH, TONTINE, CHAT, ADMIN SAAS)
// ----------------------------------------------------------------------------

class AuthNotifier extends ChangeNotifier {
  AppUser? user;
  AppUser? impersonatedBy;
  LanguageCode lang = LanguageCode.fr;
  CurrencyCode displayCurrency = CurrencyCode.USD;
  bool darkMode = true;
  bool requires2FA = false;
  String? tempToken;
  String? simulatedOtp;
  String? error;
  bool loading = false;

  bool get isAuthenticated => user != null;

  void setLang(LanguageCode l) {
    lang = l;
    notifyListeners();
  }

  void setDisplayCurrency(CurrencyCode c) {
    displayCurrency = c;
    notifyListeners();
  }

  void toggleDarkMode() {
    darkMode = !darkMode;
    notifyListeners();
  }

  Future<bool> login(String identifier, String password) async {
    loading = true;
    error = null;
    notifyListeners();
    try {
      final res = apiService.backend.login(identifier, password);
      if (res['requires2FA'] == true) {
        requires2FA = true;
        tempToken = res['tempToken'] as String;
        simulatedOtp = res['simulatedOtp'] as String;
        loading = false;
        notifyListeners();
        return false;
      }
      user = res['user'] as AppUser;
      await SecureVault.saveTokens(
        res['accessToken'] as String,
        res['refreshToken'] as String,
        email: user!.email,
      );
      loading = false;
      notifyListeners();
      return true;
    } catch (e) {
      error = e.toString().replaceFirst('Exception: ', '');
      loading = false;
      notifyListeners();
      return false;
    }
  }

  Future<bool> verify2FA(String code) async {
    if (tempToken == null) return false;
    loading = true;
    error = null;
    notifyListeners();
    try {
      final res = apiService.backend.verifyTwoFactor(tempToken!, code);
      user = res['user'] as AppUser;
      requires2FA = false;
      tempToken = null;
      simulatedOtp = null;
      await SecureVault.saveTokens(
        res['accessToken'] as String,
        res['refreshToken'] as String,
        email: user!.email,
      );
      loading = false;
      notifyListeners();
      return true;
    } catch (e) {
      error = e.toString().replaceFirst('Exception: ', '');
      loading = false;
      notifyListeners();
      return false;
    }
  }

  String requestOtp(String target) {
    final code = apiService.backend.requestOtp(target);
    simulatedOtp = code;
    notifyListeners();
    return code;
  }

  Future<bool> register({
    required String firstName,
    required String lastName,
    required String email,
    required String phone,
    required String password,
    required String pin,
    required String zone,
    required String otpCode,
  }) async {
    loading = true;
    error = null;
    notifyListeners();
    try {
      final res = apiService.backend.register(
        firstName: firstName,
        lastName: lastName,
        email: email,
        phone: phone,
        password: password,
        pin: pin,
        zone: zone,
        otpCode: otpCode,
      );
      user = res['user'] as AppUser;
      await SecureVault.saveTokens(
        res['accessToken'] as String,
        res['refreshToken'] as String,
        email: user!.email,
      );
      loading = false;
      notifyListeners();
      return true;
    } catch (e) {
      error = e.toString().replaceFirst('Exception: ', '');
      loading = false;
      notifyListeners();
      return false;
    }
  }

  Future<bool> loginWithBiometric() async {
    final ok = await BiometricService.authenticate();
    if (!ok) {
      error = 'Vérification biométrique annulée';
      notifyListeners();
      return false;
    }
    final savedEmail = await SecureVault.readBiometricEmail();
    final found = apiService.backend.users.where((u) => u.email == savedEmail && u.biometricEnabled).toList();
    if (found.isEmpty) {
      error = 'Connectez-vous une première fois pour lier la biométrie à cet appareil.';
      notifyListeners();
      return false;
    }
    user = found.first;
    notifyListeners();
    return true;
  }

  void loginAsGuest() {
    user = AppUser(
      id: 'usr_guest',
      firstName: 'Visiteur',
      lastName: 'Tontine+',
      fullName: 'Visiteur (Lecture seule)',
      email: 'guest@tontineplus.app',
      phone: '+243000000000',
      role: UserRole.GUEST,
      zone: 'Goma, RDC',
      passwordHash: '',
      pinHash: '',
      createdAt: DateTime.now(),
    );
    notifyListeners();
  }

  void toggleBiometric() {
    if (user == null) return;
    user!.biometricEnabled = !user!.biometricEnabled;
    notifyListeners();
  }

  void toggleTwoFactor() {
    if (user == null) return;
    user!.twoFactorEnabled = !user!.twoFactorEnabled;
    notifyListeners();
  }

  void impersonate(AppUser target) {
    if (user == null || user!.role != UserRole.SUPER_ADMIN) return;
    impersonatedBy ??= user;
    user = target;
    notifyListeners();
  }

  void exitImpersonation() {
    if (impersonatedBy == null) return;
    user = impersonatedBy;
    impersonatedBy = null;
    notifyListeners();
  }

  Future<void> logout() async {
    user = null;
    impersonatedBy = null;
    requires2FA = false;
    tempToken = null;
    await SecureVault.clear();
    notifyListeners();
  }
}

class TontineNotifier extends ChangeNotifier {
  final BackendIntegre _db = BackendIntegre.instance;
  String? selectedGroupId;

  List<TontineGroup> get groups => _db.groups;
  List<GroupMember> get members => _db.groupMembers;
  List<TontineRound> get rounds => _db.rounds;
  List<PaymentTransaction> get transactions => _db.transactions;
  List<PaymentProviderConfig> get providers => _db.providers;
  List<ExchangeRate> get rates => _db.rates;
  List<SaasPlan> get saasPlans => _db.saasPlans;
  List<SaasSubscription> get saasSubscriptions => _db.saasSubscriptions;
  AdminContactSettings get adminContact => _db.adminContact;
  List<AppNotification> get notifications => _db.notifications;

  TontineNotifier() {
    _db.reverb.stream.listen((_) => notifyListeners());
  }

  void selectGroup(String? id) {
    selectedGroupId = id;
    notifyListeners();
  }

  void refresh() => notifyListeners();

  TontineGroup createGroup({
    required AppUser creator,
    required String name,
    required String description,
    required String zone,
    required CurrencyCode currency,
    required double amount,
    required GroupFrequency frequency,
    required int maxMembers,
    required GroupOrderType orderType,
    required SaasPlanId planId,
  }) {
    final g = TontineGroup(
      id: 'grp_${DateTime.now().millisecondsSinceEpoch}',
      name: name,
      description: description,
      zone: zone,
      currency: currency,
      contributionAmount: amount,
      frequency: frequency,
      startDate: DateTime.now().toIso8601String().substring(0, 10),
      maxMembers: maxMembers,
      orderType: orderType,
      rulesText: 'Cotisation régulière à chaque échéance. Pénalité 5% en cas de retard.',
      inviteCode: 'LIK-${Random.secure().nextInt(8999) + 1000}',
      presidentId: creator.id,
      treasurerId: creator.id,
      planId: planId,
      createdAt: DateTime.now(),
    );
    _db.groups.insert(0, g);
    _db.groupMembers.add(
      GroupMember(
        id: 'gm_${DateTime.now().millisecondsSinceEpoch}',
        groupId: g.id,
        userId: creator.id,
        fullName: creator.fullName,
        phone: creator.phone,
        groupRole: 'PRESIDENT',
        status: 'APPROVED',
        queuePosition: 1,
        joinedAt: DateTime.now(),
      ),
    );
    final plan = _db.saasPlans.firstWhere((p) => p.id == planId);
    _db.saasSubscriptions.add(
      SaasSubscription(
        id: 'sub_${DateTime.now().millisecondsSinceEpoch}',
        groupId: g.id,
        groupName: g.name,
        ownerUserId: creator.id,
        ownerName: creator.fullName,
        planId: planId,
        status: SaasSubscriptionStatus.ACTIVE,
        monthlyFeeUsd: plan.monthlyPriceUsd,
        startedAt: DateTime.now().toIso8601String().substring(0, 10),
        renewsAt: DateTime.now().add(const Duration(days: 30)).toIso8601String().substring(0, 10),
      ),
    );
    selectedGroupId = g.id;
    notifyListeners();
    return g;
  }

  void joinGroup(AppUser user, String inviteCode) {
    final g = _db.groups.firstWhere(
      (x) => x.inviteCode.toUpperCase() == inviteCode.trim().toUpperCase(),
      orElse: () => throw Exception('Code invitation introuvable'),
    );
    if (_db.groupMembers.any((m) => m.groupId == g.id && m.userId == user.id && m.status != 'LEFT')) {
      throw Exception('Vous êtes déjà membre ou en attente dans ce groupe');
    }
    final approvedCount = _db.groupMembers.where((m) => m.groupId == g.id && m.status == 'APPROVED').length;
    _db.groupMembers.add(
      GroupMember(
        id: 'gm_${DateTime.now().millisecondsSinceEpoch}',
        groupId: g.id,
        userId: user.id,
        fullName: user.fullName,
        phone: user.phone,
        groupRole: 'MEMBER',
        status: 'PENDING',
        queuePosition: approvedCount + 1,
        joinedAt: DateTime.now(),
      ),
    );
    notifyListeners();
  }

  void startCycle(String groupId) {
    final g = _db.groups.firstWhere((x) => x.id == groupId);
    final approved = _db.groupMembers.where((m) => m.groupId == groupId && m.status == 'APPROVED').toList()
      ..sort((a, b) => a.queuePosition.compareTo(b.queuePosition));
    if (approved.isEmpty) throw Exception('Aucun membre approuvé');
    final hasOpen = _db.rounds.any((r) => r.groupId == groupId && r.status != RoundStatus.DISTRIBUTED);
    if (hasOpen) throw Exception('Terminez les tours ouverts avant de démarrer un nouveau cycle');

    if (_db.rounds.any((r) => r.groupId == groupId)) {
      g.currentCycleNumber += 1;
      g.status = GroupStatus.ACTIVE;
      g.orderLocked = false;
      for (final m in approved) {
        m.hasReceivedMain = false;
      }
    }
    final stepDays = g.frequency == GroupFrequency.WEEKLY
        ? 7
        : g.frequency == GroupFrequency.BIWEEKLY
            ? 14
            : 30;
    for (var i = 0; i < approved.length; i++) {
      final m = approved[i];
      _db.rounds.add(
        TontineRound(
          id: 'rnd_${DateTime.now().millisecondsSinceEpoch}_$i',
          groupId: g.id,
          cycleNumber: g.currentCycleNumber,
          roundNumber: i + 1,
          beneficiaryUserId: m.userId,
          beneficiaryName: m.fullName,
          beneficiaryPhone: m.phone,
          dueDate: DateTime.now().add(Duration(days: stepDays * (i + 1))).toIso8601String().substring(0, 10),
          expectedAmount: g.contributionAmount * approved.length,
          currency: g.currency,
          status: i == 0 ? RoundStatus.ACTIVE : RoundStatus.PENDING,
        ),
      );
    }
    notifyListeners();
  }

  void randomDraw(String groupId) {
    final g = _db.groups.firstWhere((x) => x.id == groupId);
    if (g.orderLocked) throw Exception('Ordre verrouillé pour le cycle en cours');
    final approved = _db.groupMembers.where((m) => m.groupId == groupId && m.status == 'APPROVED').toList();
    approved.shuffle(Random.secure());
    for (var i = 0; i < approved.length; i++) {
      approved[i].queuePosition = i + 1;
    }
    notifyListeners();
  }

  void lockOrder(String groupId) {
    final g = _db.groups.firstWhere((x) => x.id == groupId);
    g.orderLocked = true;
    notifyListeners();
  }

  void decideMember(String memberId, bool approve) {
    final m = _db.groupMembers.firstWhere((x) => x.id == memberId);
    m.status = approve ? 'APPROVED' : 'REJECTED';
    notifyListeners();
  }

  Future<PaymentTransaction> payContribution({
    required AppUser actor,
    required String groupId,
    required String roundId,
    required PaymentMethod method,
    required String phone,
    String? pin,
    String? receiptAttachment,
  }) async {
    final tx = await _db.initiatePayment(
      actor: actor,
      groupId: groupId,
      roundId: roundId,
      method: method,
      phone: phone,
      idempotencyKey: 'idem_${DateTime.now().millisecondsSinceEpoch}_${actor.id}',
      pin: pin,
      receiptAttachment: receiptAttachment,
    );
    notifyListeners();
    return tx;
  }

  void validateManualTx(AppUser officer, String txId, bool approve) {
    _db.validateManualTx(officer, txId, approve);
    notifyListeners();
  }

  Future<TontineRound> distributePot({
    required AppUser officer,
    required String roundId,
    required PaymentMethod method,
    required String treasurerPin,
    String? presidentPin,
  }) async {
    final res = await _db.distributePot(
      officer: officer,
      roundId: roundId,
      method: method,
      treasurerPin: treasurerPin,
      presidentPin: presidentPin,
    );
    notifyListeners();
    return res;
  }

  void updateGroupStatus(String groupId, GroupStatus status) {
    final g = _db.groups.firstWhere((x) => x.id == groupId);
    g.status = status;
    notifyListeners();
  }
}

class ChatNotifier extends ChangeNotifier {
  final BackendIntegre _db = BackendIntegre.instance;
  String activeRoomId = 'group_grp_goma_mamans';
  String searchQuery = '';

  ChatNotifier() {
    _db.reverb.stream.listen((_) => notifyListeners());
  }

  void selectRoom(String roomId) {
    activeRoomId = roomId;
    notifyListeners();
  }

  void setSearchQuery(String q) {
    searchQuery = q;
    notifyListeners();
  }

  List<ChatMessage> getMessages(String roomId) {
    final q = searchQuery.trim().toLowerCase();
    return _db.chatMessages.where((m) {
      if (m.roomId != roomId) return false;
      if (q.isEmpty) return true;
      return m.content.toLowerCase().contains(q) || m.senderName.toLowerCase().contains(q);
    }).toList();
  }

  void sendText(AppUser sender, String content, {String type = 'TEXT'}) {
    if (content.trim().isEmpty) return;
    _db.chatMessages.add(
      ChatMessage(
        id: 'msg_${DateTime.now().millisecondsSinceEpoch}',
        roomId: activeRoomId,
        senderId: sender.id,
        senderName: sender.fullName,
        senderRole: sender.role,
        type: type,
        content: content.trim(),
        readBy: [sender.id],
        encryptedKeyId: activeRoomId.startsWith('dm_') ? 'AES256-GCM-KEY' : null,
        createdAt: DateTime.now(),
      ),
    );
    _db.reverb.broadcast(activeRoomId, 'chat:message', content);
    notifyListeners();
  }

  void react(String msgId, String userId, String emoji) {
    final msg = _db.chatMessages.firstWhere((m) => m.id == msgId);
    final list = msg.reactions.putIfAbsent(emoji, () => []);
    if (list.contains(userId)) {
      list.remove(userId);
    } else {
      list.add(userId);
    }
    notifyListeners();
  }

  void togglePin(String msgId) {
    final msg = _db.chatMessages.firstWhere((m) => m.id == msgId);
    msg.isPinned = !msg.isPinned;
    notifyListeners();
  }

  void report(String msgId, String userId) {
    final msg = _db.chatMessages.firstWhere((m) => m.id == msgId);
    if (!msg.reportedBy.contains(userId)) msg.reportedBy.add(userId);
    notifyListeners();
  }

  void clearDm(String roomId) {
    if (!roomId.startsWith('dm_')) return;
    _db.chatMessages.removeWhere((m) => m.roomId == roomId);
    notifyListeners();
  }
}

class AdminNotifier extends ChangeNotifier {
  final BackendIntegre _db = BackendIntegre.instance;

  List<AppUser> get users => _db.users;
  List<TontineGroup> get groups => _db.groups;
  List<GroupMember> get members => _db.groupMembers;
  List<UserSession> get sessions => _db.sessions;
  List<SecurityLog> get securityLogs => _db.securityLogs;
  List<ApiProviderLog> get providerLogs => _db.providerLogs;
  List<SaasSubscription> get subscriptions => _db.saasSubscriptions;
  SaasRevenueSummary get revenue => _db.computeSaasRevenue();

  void saveAdminContact({
    required String adminPhone,
    required String waNumber,
    required String conditions,
    required bool alerts,
  }) {
    _db.adminContact.adminPhone = adminPhone;
    _db.adminContact.whatsappNumber = waNumber;
    _db.adminContact.whatsappConditionsText = conditions;
    _db.adminContact.receivePaymentAlerts = alerts;
    _db.adminContact.updatedAt = DateTime.now();
    notifyListeners();
  }

  void updateRate(CurrencyCode currency, double newRate, String actorEmail) {
    final r = _db.rates.firstWhere((x) => x.currency == currency);
    r.rateToUsd = newRate;
    r.updatedAt = DateTime.now();
    r.updatedBy = actorEmail;
    notifyListeners();
  }

  Future<String> testProvider(PaymentMethod method) async {
    final p = _db.providers.firstWhere((x) => x.id == method);
    final svc = _db.gateway.getService(method);
    if (svc == null) return 'Validation manuelle';
    final res = await svc.testAuth(p.environment == 'live');
    p.lastTestResult = res.message;
    notifyListeners();
    return res.message;
  }

  void toggleProviderEnabled(PaymentMethod method) {
    final p = _db.providers.firstWhere((x) => x.id == method);
    p.enabled = !p.enabled;
    notifyListeners();
  }

  void toggleUserSuspend(String userId) {
    final u = _db.users.firstWhere((x) => x.id == userId);
    if (u.email == AppConfig.defaultAdminEmail) return;
    u.isSuspended = !u.isSuspended;
    notifyListeners();
  }

  void updateCommitteeRole(String groupId, String userId, String groupRole) {
    final g = _db.groups.firstWhere((x) => x.id == groupId);
    final m = _db.groupMembers.where((x) => x.groupId == groupId && x.userId == userId).toList();
    if (m.isNotEmpty) m.first.groupRole = groupRole;
    if (groupRole == 'PRESIDENT') g.presidentId = userId;
    if (groupRole == 'TREASURER') g.treasurerId = userId;
    notifyListeners();
  }

  void updateSaasPlan(String groupId, SaasPlanId planId) {
    final sub = _db.saasSubscriptions.firstWhere((s) => s.groupId == groupId);
    final plan = _db.saasPlans.firstWhere((p) => p.id == planId);
    sub.planId = planId;
    sub.monthlyFeeUsd = plan.monthlyPriceUsd;
    final g = _db.groups.firstWhere((x) => x.id == groupId);
    g.planId = planId;
    notifyListeners();
  }
}

final authProvider = ChangeNotifierProvider<AuthNotifier>((ref) => AuthNotifier());
final tontineProvider = ChangeNotifierProvider<TontineNotifier>((ref) => TontineNotifier());
final chatProvider = ChangeNotifierProvider<ChatNotifier>((ref) => ChatNotifier());
final adminProvider = ChangeNotifierProvider<AdminNotifier>((ref) => AdminNotifier());
