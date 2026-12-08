// ============================================================================
// TONTINE-LIKILIMBA-THIERRY (Tontine+) — Flutter 3.35.4 / Dart Null Safety
// Fichier 3/3 : lib/app/ui.dart
// Contient : SplashAuthScreen (Login / 2FA / OTP / PIN / WA Admin), MainShell,
// DashboardScreen (fl_chart), GroupsScreen (QR / Cycles / Tirage / Enchères /
// Double PIN), PaymentsScreen (7 API Directes + file_picker + PDF),
// ChatScreen (Temps réel / DM AES-256 / Réactions / Signalement) & AdminScreen.
// ============================================================================

import 'dart:math' as math;
import 'package:file_picker/file_picker.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import 'core.dart';

// ----------------------------------------------------------------------------
// 0. ARRIÈRE-PLAN BLEU FONCÉ AVEC BULLES ANIMÉES (COMPOSITOR CANVAS)
// ----------------------------------------------------------------------------

class AnimatedBubblesBackdrop extends StatefulWidget {
  final Widget child;
  const AnimatedBubblesBackdrop({super.key, required this.child});

  @override
  State<AnimatedBubblesBackdrop> createState() => _AnimatedBubblesBackdropState();
}

class _AnimatedBubblesBackdropState extends State<AnimatedBubblesBackdrop>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(vsync: this, duration: const Duration(seconds: 18))..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Stack(
      children: [
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: isDark
                    ? const [Color(0xFF040D1E), Color(0xFF071633), Color(0xFF091E45)]
                    : const [Color(0xFFEFF6FF), Color(0xFFDBEAFE), Color(0xFFE0F2FE)],
              ),
            ),
          ),
        ),
        Positioned.fill(
          child: IgnorePointer(
            child: AnimatedBuilder(
              animation: _ctrl,
              builder: (_, __) => CustomPaint(
                painter: _BubblesPainter(progress: _ctrl.value, isDark: isDark),
              ),
            ),
          ),
        ),
        widget.child,
      ],
    );
  }
}

class _BubblesPainter extends CustomPainter {
  final double progress;
  final bool isDark;
  _BubblesPainter({required this.progress, required this.isDark});

  static const _specs = [
    (0.10, 42.0, 1.0, 0.00),
    (0.24, 68.0, 0.7, 0.22),
    (0.40, 34.0, 1.3, 0.45),
    (0.55, 86.0, 0.6, 0.65),
    (0.70, 50.0, 1.1, 0.12),
    (0.84, 60.0, 0.85, 0.55),
    (0.92, 30.0, 1.4, 0.80),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    for (var i = 0; i < _specs.length; i++) {
      final (xPct, radius, speed, phase) = _specs[i];
      final t = (progress * speed + phase) % 1.0;
      final y = size.height + radius - t * (size.height + radius * 2.5);
      final x = size.width * xPct + math.sin(t * math.pi * 2 + i) * 16;
      final paint = Paint()
        ..color = (isDark ? const Color(0xFF38BDF8) : const Color(0xFF2563EB))
            .withOpacity(isDark ? 0.14 : 0.10)
        ..style = PaintingStyle.fill;
      final rim = Paint()
        ..color = (isDark ? const Color(0xFF93C5FD) : const Color(0xFF1D4ED8))
            .withOpacity(isDark ? 0.24 : 0.18)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2;
      final center = Offset(x, y);
      canvas.drawCircle(center, radius, paint);
      canvas.drawCircle(center, radius, rim);
    }
  }

  @override
  bool shouldRepaint(covariant _BubblesPainter oldDelegate) =>
      oldDelegate.progress != progress || oldDelegate.isDark != isDark;
}

// ----------------------------------------------------------------------------
// 1. SPLASH & AUTHENTIFICATION (SANS LISTE DE COMPTES PRÉ-CONFIGURÉS)
// ----------------------------------------------------------------------------

class SplashAuthScreen extends ConsumerStatefulWidget {
  const SplashAuthScreen({super.key});

  @override
  ConsumerState<SplashAuthScreen> createState() => _SplashAuthScreenState();
}

class _SplashAuthScreenState extends ConsumerState<SplashAuthScreen> {
  String _mode = 'LOGIN'; // LOGIN | REGISTER | RESET_PIN
  final _idCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _twoFaCtrl = TextEditingController();

  // Register fields
  final _firstCtrl = TextEditingController();
  final _lastCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController(text: '+243');
  final _zoneCtrl = TextEditingController(text: 'Goma, RDC');
  final _regPassCtrl = TextEditingController();
  final _regPinCtrl = TextEditingController();
  final _otpCtrl = TextEditingController();

  @override
  void dispose() {
    _idCtrl.dispose();
    _passCtrl.dispose();
    _twoFaCtrl.dispose();
    _firstCtrl.dispose();
    _lastCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    _zoneCtrl.dispose();
    _regPassCtrl.dispose();
    _regPinCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final tontine = ref.watch(tontineProvider);
    final lang = auth.lang;
    final waDigits = tontine.adminContact.whatsappNumber.replaceAll(RegExp(r'\D'), '');

    return Scaffold(
      body: AnimatedBubblesBackdrop(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 460),
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Container(
                              width: 48,
                              height: 48,
                              decoration: BoxDecoration(
                                color: const Color(0xFF1D4ED8),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: const Icon(Icons.handshake, color: Colors.white, size: 28),
                            ),
                            const SizedBox(width: 12),
                            const Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Tontine+ · RDC 🇨🇩 / Rwanda 🇷🇼',
                                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                                  ),
                                  Text(
                                    AppConfig.slogan,
                                    style: TextStyle(fontSize: 12, color: Colors.grey),
                                  ),
                                ],
                              ),
                            ),
                            DropdownButton<LanguageCode>(
                              value: lang,
                              underline: const SizedBox(),
                              items: LanguageCode.values
                                  .map(
                                    (l) => DropdownMenuItem(
                                      value: l,
                                      child: Text(l.name.toUpperCase(), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                                    ),
                                  )
                                  .toList(),
                              onChanged: (l) {
                                if (l != null) ref.read(authProvider).setLang(l);
                              },
                            ),
                          ],
                        ),
                        const SizedBox(height: 16),
                        Row(
                          children: [
                            _modeTab('LOGIN', I18n.t(lang, 'loginTab')),
                            const SizedBox(width: 8),
                            _modeTab('REGISTER', I18n.t(lang, 'registerOtpTab')),
                            const SizedBox(width: 8),
                            _modeTab('RESET_PIN', I18n.t(lang, 'forgotPinTab')),
                          ],
                        ),
                        const SizedBox(height: 16),
                        if (auth.error != null)
                          Container(
                            padding: const EdgeInsets.all(10),
                            margin: const EdgeInsets.only(bottom: 12),
                            decoration: BoxDecoration(
                              color: Colors.red.withOpacity(0.1),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(auth.error!, style: const TextStyle(color: Colors.red, fontSize: 12)),
                          ),
                        if (auth.simulatedOtp != null)
                          Container(
                            padding: const EdgeInsets.all(10),
                            margin: const EdgeInsets.only(bottom: 12),
                            decoration: BoxDecoration(
                              color: const Color(0xFF38BDF8).withOpacity(0.14),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              I18n.t(lang, 'sandboxOtpCode', {'code': auth.simulatedOtp!}),
                              style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                            ),
                          ),
                        if (_mode == 'LOGIN' && !auth.requires2FA) ...[
                          TextField(
                            controller: _idCtrl,
                            decoration: InputDecoration(
                              labelText: I18n.t(lang, 'emailOrPhone'),
                              border: const OutlineInputBorder(),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _passCtrl,
                            obscureText: true,
                            decoration: InputDecoration(
                              labelText: I18n.t(lang, 'password'),
                              border: const OutlineInputBorder(),
                            ),
                          ),
                          const SizedBox(height: 14),
                          ElevatedButton(
                            onPressed: auth.loading
                                ? null
                                : () => ref.read(authProvider).login(_idCtrl.text, _passCtrl.text),
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFF1D4ED8),
                              foregroundColor: Colors.white,
                              minimumSize: const Size.fromHeight(46),
                            ),
                            child: Text(auth.loading ? I18n.t(lang, 'connecting') : I18n.t(lang, 'signIn')),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              Expanded(
                                child: OutlinedButton.icon(
                                  onPressed: () => ref.read(authProvider).loginWithBiometric(),
                                  icon: const Icon(Icons.fingerprint, size: 18),
                                  label: Text(I18n.t(lang, 'biometric'), style: const TextStyle(fontSize: 12)),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: OutlinedButton(
                                  onPressed: () => ref.read(authProvider).loginAsGuest(),
                                  child: Text(I18n.t(lang, 'guestMode'), style: const TextStyle(fontSize: 12)),
                                ),
                              ),
                            ],
                          ),
                        ] else if (_mode == 'LOGIN' && auth.requires2FA) ...[
                          TextField(
                            controller: _twoFaCtrl,
                            keyboardType: TextInputType.number,
                            maxLength: 6,
                            decoration: InputDecoration(
                              labelText: I18n.t(lang, 'twoFaLabel'),
                              border: const OutlineInputBorder(),
                            ),
                          ),
                          const SizedBox(height: 10),
                          ElevatedButton(
                            onPressed: () => ref.read(authProvider).verify2FA(_twoFaCtrl.text),
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFF1D4ED8),
                              foregroundColor: Colors.white,
                              minimumSize: const Size.fromHeight(46),
                            ),
                            child: Text(I18n.t(lang, 'validate2fa')),
                          ),
                        ] else if (_mode == 'REGISTER') ...[
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _firstCtrl,
                                  decoration: InputDecoration(labelText: I18n.t(lang, 'firstName'), border: const OutlineInputBorder()),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: TextField(
                                  controller: _lastCtrl,
                                  decoration: InputDecoration(labelText: I18n.t(lang, 'lastName'), border: const OutlineInputBorder()),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _emailCtrl,
                            decoration: InputDecoration(labelText: I18n.t(lang, 'email'), border: const OutlineInputBorder()),
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _phoneCtrl,
                            decoration: InputDecoration(labelText: I18n.t(lang, 'phoneE164'), border: const OutlineInputBorder()),
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _regPassCtrl,
                                  obscureText: true,
                                  decoration: InputDecoration(labelText: I18n.t(lang, 'password'), border: const OutlineInputBorder()),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: TextField(
                                  controller: _regPinCtrl,
                                  obscureText: true,
                                  maxLength: 4,
                                  keyboardType: TextInputType.number,
                                  decoration: InputDecoration(labelText: I18n.t(lang, 'pin4Digits'), border: const OutlineInputBorder(), counterText: ''),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _otpCtrl,
                                  keyboardType: TextInputType.number,
                                  decoration: InputDecoration(labelText: I18n.t(lang, 'otpSmsCode'), border: const OutlineInputBorder()),
                                ),
                              ),
                              const SizedBox(width: 8),
                              OutlinedButton(
                                onPressed: () => ref.read(authProvider).requestOtp(_phoneCtrl.text),
                                child: Text(I18n.t(lang, 'receiveOtp')),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          ElevatedButton(
                            onPressed: () => ref.read(authProvider).register(
                                  firstName: _firstCtrl.text,
                                  lastName: _lastCtrl.text,
                                  email: _emailCtrl.text,
                                  phone: _phoneCtrl.text,
                                  password: _regPassCtrl.text,
                                  pin: _regPinCtrl.text,
                                  zone: _zoneCtrl.text,
                                  otpCode: _otpCtrl.text,
                                ),
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFF1D4ED8),
                              foregroundColor: Colors.white,
                              minimumSize: const Size.fromHeight(46),
                            ),
                            child: Text(I18n.t(lang, 'createAccount')),
                          ),
                        ] else ...[
                          TextField(
                            controller: _idCtrl,
                            decoration: InputDecoration(labelText: I18n.t(lang, 'emailOrPhoneShort'), border: const OutlineInputBorder()),
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _otpCtrl,
                                  decoration: InputDecoration(labelText: I18n.t(lang, 'otpCode'), border: const OutlineInputBorder()),
                                ),
                              ),
                              const SizedBox(width: 8),
                              OutlinedButton(
                                onPressed: () => ref.read(authProvider).requestOtp(_idCtrl.text),
                                child: Text(I18n.t(lang, 'sendOtp')),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _regPinCtrl,
                            maxLength: 4,
                            keyboardType: TextInputType.number,
                            decoration: InputDecoration(labelText: I18n.t(lang, 'newPin4Digits'), border: const OutlineInputBorder()),
                          ),
                          ElevatedButton(
                            onPressed: () {
                              try {
                                BackendIntegre.instance.resetPin(_idCtrl.text, _otpCtrl.text, _regPinCtrl.text);
                                setState(() => _mode = 'LOGIN');
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(content: Text(I18n.t(lang, 'pinResetOk'))),
                                );
                              } catch (e) {
                                ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                              }
                            },
                            child: Text(I18n.t(lang, 'resetPinBtn')),
                          ),
                        ],
                        const Divider(height: 28),
                        TextButton.icon(
                          onPressed: () => launchUrl(
                            Uri.parse(
                              'https://wa.me/$waDigits?text=${Uri.encodeComponent(tontine.adminContact.whatsappConditionsText)}',
                            ),
                          ),
                          icon: const Icon(Icons.chat, color: Color(0xFF1D4ED8)),
                          label: Text(
                            I18n.t(lang, 'waAdminPrefix', {'phone': tontine.adminContact.whatsappNumber}),
                            style: const TextStyle(fontSize: 12),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _modeTab(String key, String label) {
    final active = _mode == key;
    return Expanded(
      child: OutlinedButton(
        onPressed: () => setState(() => _mode = key),
        style: OutlinedButton.styleFrom(
          backgroundColor: active ? const Color(0xFF1D4ED8) : null,
          foregroundColor: active ? Colors.white : null,
          padding: const EdgeInsets.symmetric(vertical: 10),
        ),
        child: Text(label, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600)),
      ),
    );
  }
}

// ----------------------------------------------------------------------------
// 2. SHELL PRINCIPAL & NAVIGATION (LANGUE 1-CLIC, DEVISE, DARK MODE)
// ----------------------------------------------------------------------------

class MainShell extends ConsumerStatefulWidget {
  const MainShell({super.key});

  @override
  ConsumerState<MainShell> createState() => _MainShellState();
}

class _MainShellState extends ConsumerState<MainShell> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final user = auth.user!;
    final lang = auth.lang;

    final pages = [
      const DashboardScreen(),
      const GroupsScreen(),
      const PaymentsScreen(),
      const ChatScreen(),
      const AdminScreen(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(AppConfig.appDisplayName, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
            Text('${user.fullName} · ${I18n.role(lang, user.role)}', style: const TextStyle(fontSize: 11, color: Colors.grey)),
          ],
        ),
        actions: [
          DropdownButton<LanguageCode>(
            value: auth.lang,
            underline: const SizedBox(),
            items: LanguageCode.values
                .map((l) => DropdownMenuItem(value: l, child: Text(l.name.toUpperCase(), style: const TextStyle(fontSize: 12))))
                .toList(),
            onChanged: (l) {
              if (l != null) ref.read(authProvider).setLang(l);
            },
          ),
          const SizedBox(width: 6),
          DropdownButton<CurrencyCode>(
            value: auth.displayCurrency,
            underline: const SizedBox(),
            items: CurrencyCode.values
                .map((c) => DropdownMenuItem(value: c, child: Text(c.name, style: const TextStyle(fontSize: 12))))
                .toList(),
            onChanged: (c) {
              if (c != null) ref.read(authProvider).setDisplayCurrency(c);
            },
          ),
          IconButton(
            icon: Icon(auth.darkMode ? Icons.light_mode : Icons.dark_mode, size: 20),
            onPressed: () => ref.read(authProvider).toggleDarkMode(),
          ),
          IconButton(
            tooltip: I18n.t(lang, 'logout'),
            icon: const Icon(Icons.logout, size: 20),
            onPressed: () => ref.read(authProvider).logout(),
          ),
        ],
      ),
      body: AnimatedBubblesBackdrop(
        child: Column(
          children: [
            if (auth.impersonatedBy != null)
              Container(
                width: double.infinity,
                color: Colors.amber.shade700,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      I18n.t(lang, 'impersonationBanner', {'name': user.fullName}),
                      style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.bold),
                    ),
                    TextButton(
                      onPressed: () => ref.read(authProvider).exitImpersonation(),
                      child: Text(I18n.t(lang, 'exit'), style: const TextStyle(color: Colors.white)),
                    ),
                  ],
                ),
              ),
            Expanded(child: pages[_tab]),
          ],
        ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          NavigationDestination(icon: const Icon(Icons.dashboard_outlined), label: I18n.t(lang, 'dashboard')),
          NavigationDestination(icon: const Icon(Icons.groups_outlined), label: I18n.t(lang, 'groups')),
          NavigationDestination(icon: const Icon(Icons.payments_outlined), label: I18n.t(lang, 'payments')),
          NavigationDestination(icon: const Icon(Icons.chat_bubble_outline), label: I18n.t(lang, 'chat')),
          NavigationDestination(icon: const Icon(Icons.admin_panel_settings_outlined), label: I18n.t(lang, 'admin')),
        ],
      ),
    );
  }
}

// ----------------------------------------------------------------------------
// 3. DASHBOARD FINANCIER (KPI + FL_CHART + ALERTES ÉCHÉANCE PROCHE)
// ----------------------------------------------------------------------------

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);
    final tontine = ref.watch(tontineProvider);
    final lang = auth.lang;
    final rates = tontine.rates;
    final cur = auth.displayCurrency;
    final user = auth.user!;

    final paidTotalUsd = tontine.transactions
        .where((t) => t.status == PaymentStatus.PAID)
        .fold<double>(0, (s, t) => s + CurrencyFormatter.convert(t.amount, t.currency, CurrencyCode.USD, rates));

    final upcomingRounds = tontine.rounds
        .where((r) => r.status == RoundStatus.ACTIVE || r.status == RoundStatus.OVERDUE)
        .toList();

    final monthlyTotals = List<double>.filled(6, 0);
    final now = DateTime.now();
    for (final tx in tontine.transactions.where((t) => t.status == PaymentStatus.PAID)) {
      final diffMonths = (now.year - tx.createdAt.year) * 12 + (now.month - tx.createdAt.month);
      if (diffMonths >= 0 && diffMonths < 6) {
        final idx = 5 - diffMonths;
        monthlyTotals[idx] += CurrencyFormatter.convert(tx.amount, tx.currency, cur, rates);
      }
    }

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Wrap(
          spacing: 12,
          runSpacing: 12,
          children: [
            _kpiCard(I18n.t(lang, 'totalCollected'), CurrencyFormatter.format(paidTotalUsd, CurrencyCode.USD, cur, rates), Icons.account_balance_wallet),
            _kpiCard(I18n.t(lang, 'activeGroups'), '${tontine.groups.where((g) => g.status == GroupStatus.ACTIVE).length}', Icons.groups),
            _kpiCard(I18n.t(lang, 'trustScore'), '${user.trustScore}%', Icons.verified_user),
            _kpiCard(I18n.t(lang, 'openRounds'), '${upcomingRounds.length}', Icons.event_available),
          ],
        ),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(I18n.t(lang, 'contribVolume6m', {'cur': cur.name}), style: const TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 14),
                SizedBox(
                  height: 180,
                  child: BarChart(
                    BarChartData(
                      borderData: FlBorderData(show: false),
                      gridData: const FlGridData(show: true),
                      barGroups: List.generate(
                        6,
                        (i) => BarChartGroupData(
                          x: i,
                          barRods: [
                            BarChartRodData(
                              toY: monthlyTotals[i] <= 0 ? 1 : monthlyTotals[i],
                              color: const Color(0xFF1D4ED8),
                              width: 18,
                              borderRadius: BorderRadius.circular(4),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Text(I18n.t(lang, 'activeRoundsDue'), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
        const SizedBox(height: 8),
        ...upcomingRounds.map((r) => Card(
              child: ListTile(
                title: Text(I18n.t(lang, 'roundPrefix', {'num': '${r.roundNumber}', 'name': r.beneficiaryName})),
                subtitle: Text(
                  I18n.t(lang, 'duePrefix', {
                    'date': r.dueDate,
                    'collected': '${r.collectedAmount}',
                    'expected': '${r.expectedAmount}',
                    'cur': r.currency.name,
                  }),
                ),
                trailing: Text(
                  I18n.roundStatus(lang, r.status),
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 11,
                    color: r.status == RoundStatus.OVERDUE ? Colors.red : const Color(0xFF1D4ED8),
                  ),
                ),
              ),
            )),
      ],
    );
  }

  Widget _kpiCard(String label, String value, IconData icon) {
    return SizedBox(
      width: 170,
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, color: const Color(0xFF1D4ED8), size: 20),
              const SizedBox(height: 8),
              Text(label, style: const TextStyle(fontSize: 11, color: Colors.grey)),
              const SizedBox(height: 4),
              Text(value, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            ],
          ),
        ),
      ),
    );
  }
}

// ----------------------------------------------------------------------------
// 4. GESTION DES GROUPES (QR INVITE, TIRAGE, CYCLES, DISTRIBUTION MAIN)
// ----------------------------------------------------------------------------

class GroupsScreen extends ConsumerWidget {
  const GroupsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);
    final tontine = ref.watch(tontineProvider);
    final lang = auth.lang;
    final user = auth.user!;
    final groups = tontine.groups;
    final active = groups.firstWhere(
      (g) => g.id == tontine.selectedGroupId,
      orElse: () => groups.first,
    );
    final gMembers = tontine.members.where((m) => m.groupId == active.id).toList()
      ..sort((a, b) => a.queuePosition.compareTo(b.queuePosition));
    final gRounds = tontine.rounds.where((r) => r.groupId == active.id).toList();
    final isOfficer = user.role == UserRole.SUPER_ADMIN ||
        user.role == UserRole.PRESIDENT ||
        user.role == UserRole.TREASURER ||
        active.presidentId == user.id;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: DropdownButtonFormField<String>(
                value: active.id,
                decoration: InputDecoration(labelText: I18n.t(lang, 'selectedGroup'), border: const OutlineInputBorder()),
                items: groups
                    .map((g) => DropdownMenuItem(value: g.id, child: Text('${g.name} (${g.currency.name})')))
                    .toList(),
                onChanged: (id) => ref.read(tontineProvider).selectGroup(id),
              ),
            ),
            const SizedBox(width: 8),
            ElevatedButton.icon(
              onPressed: () => _showCreateDialog(context, ref, user, lang),
              icon: const Icon(Icons.add, size: 18),
              label: Text(I18n.t(lang, 'create')),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                QrImageView(data: 'https://tontineplus.app/join/${active.inviteCode}', size: 84),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(active.name, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                      Text(
                        I18n.t(lang, 'cycleLabel', {
                          'zone': active.zone,
                          'cycle': '${active.currentCycleNumber}',
                          'plan': active.planId.name,
                        }),
                        style: const TextStyle(fontSize: 12, color: Colors.grey),
                      ),
                      Text(
                        I18n.t(lang, 'codeLabel', {
                          'code': active.inviteCode,
                          'amount': '${active.contributionAmount}',
                          'cur': active.currency.name,
                        }),
                        style: const TextStyle(fontSize: 12),
                      ),
                      const SizedBox(height: 8),
                      if (isOfficer)
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            OutlinedButton(
                              onPressed: () {
                                try {
                                  ref.read(tontineProvider).startCycle(active.id);
                                } catch (e) {
                                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                }
                              },
                              child: Text(I18n.t(lang, 'generateCycle'), style: const TextStyle(fontSize: 11)),
                            ),
                            if (!active.orderLocked)
                              OutlinedButton(
                                onPressed: () => ref.read(tontineProvider).randomDraw(active.id),
                                child: Text(I18n.t(lang, 'randomDraw'), style: const TextStyle(fontSize: 11)),
                              ),
                            if (!active.orderLocked)
                              OutlinedButton(
                                onPressed: () => ref.read(tontineProvider).lockOrder(active.id),
                                child: Text(I18n.t(lang, 'lockOrder'), style: const TextStyle(fontSize: 11)),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Text(I18n.t(lang, 'cycleRounds', {'count': '${gRounds.length}'}), style: const TextStyle(fontWeight: FontWeight.bold)),
        const SizedBox(height: 6),
        ...gRounds.map((r) => Card(
              child: ListTile(
                title: Text(I18n.t(lang, 'roundPrefix', {'num': '${r.roundNumber}', 'name': r.beneficiaryName})),
                subtitle: Text('${r.dueDate} · ${r.collectedAmount}/${r.expectedAmount} ${r.currency.name} · ${I18n.roundStatus(lang, r.status)}'),
                trailing: r.status == RoundStatus.COLLECTED && isOfficer
                    ? ElevatedButton(
                        onPressed: () => _showDistributeDialog(context, ref, user, active, r, lang),
                        style: ElevatedButton.styleFrom(backgroundColor: Colors.amber.shade700, foregroundColor: Colors.white),
                        child: Text(I18n.t(lang, 'takePot'), style: const TextStyle(fontSize: 11)),
                      )
                    : r.status == RoundStatus.DISTRIBUTED
                        ? Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              IconButton(
                                tooltip: I18n.t(lang, 'shareSlipWa'),
                                icon: const Icon(Icons.share, color: Color(0xFF38BDF8)),
                                onPressed: () {
                                  final digits = r.beneficiaryPhone.replaceAll(RegExp(r'\D'), '');
                                  final msg = PdfExportService.buildPayoutShareText(active, r, lang);
                                  launchUrl(Uri.parse('https://wa.me/$digits?text=${Uri.encodeComponent(msg)}'));
                                },
                              ),
                              IconButton(
                                icon: const Icon(Icons.picture_as_pdf),
                                onPressed: () => PdfExportService.printPayoutSlip(active, r),
                              ),
                            ],
                          )
                        : null,
              ),
            )),
        const SizedBox(height: 12),
        Text(I18n.t(lang, 'membersLabel', {'count': '${gMembers.length}'}), style: const TextStyle(fontWeight: FontWeight.bold)),
        ...gMembers.map((m) => ListTile(
              dense: true,
              leading: CircleAvatar(child: Text('#${m.queuePosition}')),
              title: Text(m.fullName),
              subtitle: Text(
                I18n.t(lang, 'memberSub', {
                  'role': I18n.groupRole(lang, m.groupRole),
                  'status': I18n.memberStatus(lang, m.status),
                  'score': '${m.trustScore}',
                }),
              ),
              trailing: m.status == 'PENDING' && isOfficer
                  ? TextButton(
                      onPressed: () => ref.read(tontineProvider).decideMember(m.id, true),
                      child: Text(I18n.t(lang, 'approve')),
                    )
                  : Text(m.hasReceivedMain ? I18n.t(lang, 'potReceived') : I18n.t(lang, 'waiting'), style: const TextStyle(fontSize: 11)),
            )),
      ],
    );
  }

  void _showCreateDialog(BuildContext context, WidgetRef ref, AppUser user, LanguageCode lang) {
    final nameCtrl = TextEditingController();
    final amtCtrl = TextEditingController(text: '100');
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(I18n.t(lang, 'newSaasGroup')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: nameCtrl, decoration: InputDecoration(labelText: I18n.t(lang, 'groupName'))),
            TextField(controller: amtCtrl, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: I18n.t(lang, 'contribUsd'))),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(I18n.t(lang, 'cancel'))),
          ElevatedButton(
            onPressed: () {
              if (nameCtrl.text.trim().isEmpty) return;
              ref.read(tontineProvider).createGroup(
                    creator: user,
                    name: nameCtrl.text.trim(),
                    description: 'Tontine',
                    zone: user.zone,
                    currency: CurrencyCode.USD,
                    amount: double.tryParse(amtCtrl.text) ?? 100,
                    frequency: GroupFrequency.MONTHLY,
                    maxMembers: 15,
                    orderType: GroupOrderType.FIXED,
                    planId: SaasPlanId.PRO,
                  );
              Navigator.pop(context);
            },
            child: Text(I18n.t(lang, 'create')),
          ),
        ],
      ),
    );
  }

  void _showDistributeDialog(
    BuildContext context,
    WidgetRef ref,
    AppUser officer,
    TontineGroup group,
    TontineRound round,
    LanguageCode lang,
  ) {
    final pinCtrl = TextEditingController();
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(I18n.t(lang, 'distributeTitle', {'num': '${round.roundNumber}'})),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              I18n.t(lang, 'beneficiaryPrefix', {
                'name': round.beneficiaryName,
                'amount': '${round.collectedAmount}',
                'cur': round.currency.name,
              }),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: pinCtrl,
              obscureText: true,
              maxLength: 4,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(labelText: I18n.t(lang, 'confirmPin4'), border: const OutlineInputBorder()),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(I18n.t(lang, 'cancel'))),
          ElevatedButton(
            onPressed: () async {
              try {
                await ref.read(tontineProvider).distributePot(
                      officer: officer,
                      roundId: round.id,
                      method: PaymentMethod.AIRTEL_DIRECT,
                      treasurerPin: pinCtrl.text,
                    );
                if (context.mounted) Navigator.pop(context);
              } catch (e) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                }
              }
            },
            child: Text(I18n.t(lang, 'confirmTransfer')),
          ),
        ],
      ),
    );
  }
}

// ----------------------------------------------------------------------------
// 5. PAIEMENTS MOBILE MONEY (7 OPÉRATEURS DIRECTS + PREUVE FILE_PICKER + PDF)
// ----------------------------------------------------------------------------

class PaymentsScreen extends ConsumerStatefulWidget {
  const PaymentsScreen({super.key});

  @override
  ConsumerState<PaymentsScreen> createState() => _PaymentsScreenState();
}

class _PaymentsScreenState extends ConsumerState<PaymentsScreen> {
  PaymentMethod _method = PaymentMethod.AIRTEL_DIRECT;
  final _phoneCtrl = TextEditingController();
  final _pinCtrl = TextEditingController();
  String? _selectedRoundId;
  String? _attachmentName;

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final tontine = ref.watch(tontineProvider);
    final lang = auth.lang;
    final user = auth.user!;
    if (_phoneCtrl.text.isEmpty) _phoneCtrl.text = user.phone;

    final openRounds = tontine.rounds
        .where((r) => r.status == RoundStatus.ACTIVE || r.status == RoundStatus.OVERDUE)
        .toList();
    final round = openRounds.isEmpty
        ? null
        : openRounds.firstWhere((r) => r.id == _selectedRoundId, orElse: () => openRounds.first);
    final isOfficer = user.role == UserRole.SUPER_ADMIN || user.role == UserRole.PRESIDENT || user.role == UserRole.TREASURER;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(I18n.t(lang, 'payTitle'), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                const SizedBox(height: 12),
                if (round != null) ...[
                  DropdownButtonFormField<String>(
                    value: round.id,
                    decoration: InputDecoration(labelText: I18n.t(lang, 'roundToPay'), border: const OutlineInputBorder()),
                    items: openRounds
                        .map((r) => DropdownMenuItem(value: r.id, child: Text('${I18n.t(lang, 'roundPrefix', {'num': '${r.roundNumber}', 'name': r.beneficiaryName})} (${r.expectedAmount} ${r.currency.name})')))
                        .toList(),
                    onChanged: (v) => setState(() => _selectedRoundId = v),
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<PaymentMethod>(
                    value: _method,
                    decoration: InputDecoration(labelText: I18n.t(lang, 'operatorLabel'), border: const OutlineInputBorder()),
                    items: tontine.providers
                        .where((p) => p.enabled)
                        .map((p) => DropdownMenuItem(value: p.id, child: Text('${p.label} (${p.feePercent}%)')))
                        .toList(),
                    onChanged: (m) {
                      if (m != null) setState(() => _method = m);
                    },
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _phoneCtrl,
                    decoration: InputDecoration(labelText: I18n.t(lang, 'mobileMoneyPhone'), border: const OutlineInputBorder()),
                  ),
                  const SizedBox(height: 10),
                  if (_method == PaymentMethod.MOBILE_MANUAL)
                    OutlinedButton.icon(
                      onPressed: () async {
                        final res = await FilePicker.platform.pickFiles(type: FileType.any);
                        if (res != null && res.files.isNotEmpty) {
                          setState(() => _attachmentName = res.files.first.name);
                        }
                      },
                      icon: const Icon(Icons.attach_file),
                      label: Text(_attachmentName ?? I18n.t(lang, 'attachReceipt')),
                    ),
                  TextField(
                    controller: _pinCtrl,
                    obscureText: true,
                    maxLength: 4,
                    keyboardType: TextInputType.number,
                    decoration: InputDecoration(labelText: I18n.t(lang, 'confirmPin'), border: const OutlineInputBorder()),
                  ),
                  ElevatedButton(
                    onPressed: () async {
                      try {
                        await ref.read(tontineProvider).payContribution(
                              actor: user,
                              groupId: round.groupId,
                              roundId: round.id,
                              method: _method,
                              phone: _phoneCtrl.text,
                              pin: _pinCtrl.text,
                              receiptAttachment: _attachmentName,
                            );
                        _pinCtrl.clear();
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text(I18n.t(lang, 'contribSaved'))),
                          );
                        }
                      } catch (e) {
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                        }
                      }
                    },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF1D4ED8),
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(44),
                    ),
                    child: Text(I18n.t(lang, 'payNow')),
                  ),
                ] else
                  Text(I18n.t(lang, 'noOpenRound')),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Text(I18n.t(lang, 'txHistory', {'count': '${tontine.transactions.length}'}), style: const TextStyle(fontWeight: FontWeight.bold)),
        const SizedBox(height: 6),
        ...tontine.transactions.map((tx) => Card(
              child: ListTile(
                title: Text('${tx.userName} · ${tx.amount} ${tx.currency.name}'),
                subtitle: Text('${tx.operatorName} · ${tx.providerTxId} · ${I18n.paymentStatus(lang, tx.status)}'),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (tx.status == PaymentStatus.PENDING_VALIDATION && isOfficer)
                      TextButton(
                        onPressed: () => ref.read(tontineProvider).validateManualTx(user, tx.id, true),
                        child: Text(I18n.t(lang, 'approve')),
                      ),
                    if (tx.status == PaymentStatus.PAID)
                      IconButton(
                        tooltip: I18n.t(lang, 'shareReceiptWa'),
                        icon: const Icon(Icons.share, color: Color(0xFF38BDF8)),
                        onPressed: () {
                          final digits = tx.userPhone.replaceAll(RegExp(r'\D'), '');
                          final msg = PdfExportService.buildContributionShareText(tx, lang);
                          launchUrl(Uri.parse('https://wa.me/$digits?text=${Uri.encodeComponent(msg)}'));
                        },
                      ),
                    IconButton(
                      icon: const Icon(Icons.picture_as_pdf),
                      onPressed: () => PdfExportService.printContributionReceipt(tx),
                    ),
                  ],
                ),
              ),
            )),
      ],
    );
  }
}

// ----------------------------------------------------------------------------
// 6. MESSAGERIE TEMPS RÉEL (LARAVEL REVERB + DM AES-256 + MODÉRATION)
// ----------------------------------------------------------------------------

class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key});

  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final _msgCtrl = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final tontine = ref.watch(tontineProvider);
    final chat = ref.watch(chatProvider);
    final lang = auth.lang;
    final user = auth.user!;
    final messages = chat.getMessages(chat.activeRoomId);

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.all(10),
          child: DropdownButtonFormField<String>(
            value: chat.activeRoomId,
            decoration: InputDecoration(labelText: I18n.t(lang, 'reverbRoomLabel'), border: const OutlineInputBorder()),
            items: tontine.groups
                .map((g) => DropdownMenuItem(value: 'group_${g.id}', child: Text(I18n.t(lang, 'groupPrefix', {'name': g.name}))))
                .toList(),
            onChanged: (r) {
              if (r != null) ref.read(chatProvider).selectRoom(r);
            },
          ),
        ),
        Expanded(
          child: ListView.builder(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            itemCount: messages.length,
            itemBuilder: (_, i) {
              final m = messages[i];
              final isMine = m.senderId == user.id;
              return Align(
                alignment: isMine ? Alignment.centerRight : Alignment.centerLeft,
                child: Card(
                  color: isMine ? const Color(0xFF1D4ED8) : null,
                  child: Padding(
                    padding: const EdgeInsets.all(10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (!isMine)
                          Text(m.senderName, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold)),
                        Text(m.content, style: TextStyle(color: isMine ? Colors.white : null)),
                        const SizedBox(height: 4),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            InkWell(
                              onTap: () => ref.read(chatProvider).react(m.id, user.id, '👍'),
                              child: Text('👍 ${m.reactions['👍']?.length ?? 0}', style: const TextStyle(fontSize: 11)),
                            ),
                            if (!isMine) ...[
                              const SizedBox(width: 10),
                              InkWell(
                                onTap: () => ref.read(chatProvider).report(m.id, user.id),
                                child: const Icon(Icons.flag_outlined, size: 14),
                              ),
                            ],
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(10),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _msgCtrl,
                  decoration: InputDecoration(
                    hintText: I18n.t(lang, 'sendMessage'),
                    border: const OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                onPressed: () {
                  ref.read(chatProvider).sendText(user, _msgCtrl.text);
                  _msgCtrl.clear();
                },
                icon: const Icon(Icons.send),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

// ----------------------------------------------------------------------------
// 7. CONSOLE ADMIN, SAAS MULTI-TENANT, COMITÉS & OPÉRATEURS PUBLICS
// ----------------------------------------------------------------------------

class AdminScreen extends ConsumerStatefulWidget {
  const AdminScreen({super.key});

  @override
  ConsumerState<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends ConsumerState<AdminScreen> {
  final _phoneCtrl = TextEditingController();
  final _waCtrl = TextEditingController();
  bool _init = false;

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final tontine = ref.watch(tontineProvider);
    final admin = ref.watch(adminProvider);
    final lang = auth.lang;
    final user = auth.user!;

    if (!_init) {
      _init = true;
      _phoneCtrl.text = tontine.adminContact.adminPhone;
      _waCtrl.text = tontine.adminContact.whatsappNumber;
    }

    final rev = admin.revenue;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(I18n.t(lang, 'personalSecurityTitle'), style: const TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 6),
                Text('${user.fullName} · ${user.email} · ${user.phone}'),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  children: [
                    OutlinedButton.icon(
                      onPressed: () => ref.read(authProvider).toggleBiometric(),
                      icon: const Icon(Icons.fingerprint, size: 18),
                      label: Text(user.biometricEnabled ? I18n.t(lang, 'biometricActive') : I18n.t(lang, 'enableBiometric')),
                    ),
                    OutlinedButton.icon(
                      onPressed: () => ref.read(authProvider).toggleTwoFactor(),
                      icon: const Icon(Icons.security, size: 18),
                      label: Text(user.twoFactorEnabled ? I18n.t(lang, 'twoFaActive') : I18n.t(lang, 'enableTwoFa')),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        if (user.role == UserRole.SUPER_ADMIN) ...[
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(I18n.t(lang, 'saasRevenueTitle'), style: const TextStyle(fontWeight: FontWeight.bold)),
                  const SizedBox(height: 6),
                  Text(
                    I18n.t(lang, 'saasMetrics', {
                      'mrr': '${rev.mrrUsd}',
                      'arr': '${rev.arrUsd}',
                      'fee': '${rev.transactionFeeVolumeUsd}',
                    }),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _phoneCtrl, decoration: InputDecoration(labelText: I18n.t(lang, 'adminPhoneLabel'), border: const OutlineInputBorder())),
                  const SizedBox(height: 8),
                  TextField(controller: _waCtrl, decoration: InputDecoration(labelText: I18n.t(lang, 'adminWaLabel'), border: const OutlineInputBorder())),
                  const SizedBox(height: 8),
                  ElevatedButton(
                    onPressed: () => ref.read(adminProvider).saveAdminContact(
                          adminPhone: _phoneCtrl.text,
                          waNumber: _waCtrl.text,
                          conditions: tontine.adminContact.whatsappConditionsText,
                          alerts: true,
                        ),
                    child: Text(I18n.t(lang, 'saveAdminContact')),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Text(I18n.t(lang, 'accountsCommitteeTitle'), style: const TextStyle(fontWeight: FontWeight.bold)),
          ...admin.users.map((u) => Card(
                child: ListTile(
                  title: Text('${u.fullName} (${I18n.role(lang, u.role)})'),
                  subtitle: Text('${u.email} · ${u.phone}'),
                  trailing: u.id != user.id
                      ? ElevatedButton(
                          onPressed: () => ref.read(authProvider).impersonate(u),
                          child: Text(I18n.t(lang, 'accessBtn'), style: const TextStyle(fontSize: 11)),
                        )
                      : null,
                ),
              )),
          const SizedBox(height: 12),
          Text(I18n.t(lang, 'publicApisTitle'), style: const TextStyle(fontWeight: FontWeight.bold)),
          ...tontine.providers.map((p) => Card(
                child: ListTile(
                  title: Text(p.label),
                  subtitle: Text(p.lastTestResult ?? p.endpointSummary, maxLines: 2),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      TextButton(
                        onPressed: () => ref.read(adminProvider).testProvider(p.id),
                        child: Text(I18n.t(lang, 'testBtn')),
                      ),
                      Switch(
                        value: p.enabled,
                        onChanged: (_) => ref.read(adminProvider).toggleProviderEnabled(p.id),
                      ),
                    ],
                  ),
                ),
              )),
        ],
      ],
    );
  }
}
