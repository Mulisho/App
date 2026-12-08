// ============================================================================
// TONTINE-LIKILIMBA-THIERRY (Tontine+) — Flutter 3.35.4 / Dart Null Safety
// Fichier 1/3 : lib/main.dart
// Architecture originale fidèle : Riverpod + Core intégré + UI Material 3
// ============================================================================

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'app/core.dart';
import 'app/ui.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Initialise le backend intégré (ou bascule vers ApiConfig.remoteBaseUrl)
  await BackendIntegre.instance.ensureSeeded();
  runApp(const ProviderScope(child: TontinePlusApp()));
}

class TontinePlusApp extends ConsumerWidget {
  const TontinePlusApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);

    return MaterialApp(
      title: AppConfig.appDisplayName,
      debugShowCheckedModeBanner: false,
      themeMode: auth.darkMode ? ThemeMode.dark : ThemeMode.light,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF1D4ED8),
          primary: const Color(0xFF1D4ED8),
          secondary: const Color(0xFF38BDF8),
          brightness: Brightness.light,
        ),
        scaffoldBackgroundColor: const Color(0xFFEFF6FF),
        appBarTheme: const AppBarTheme(
          backgroundColor: Color(0xFFFFFFFF),
          foregroundColor: Color(0xFF0F172A),
          elevation: 0,
        ),
        cardTheme: CardThemeData(
          elevation: 0,
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: Color(0xFFBFDBFE)),
          ),
        ),
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF38BDF8),
          primary: const Color(0xFF2563EB),
          secondary: const Color(0xFF38BDF8),
          brightness: Brightness.dark,
        ),
        scaffoldBackgroundColor: const Color(0xFF040D1E),
        appBarTheme: const AppBarTheme(
          backgroundColor: Color(0xFF081734),
          foregroundColor: Colors.white,
          elevation: 0,
        ),
        cardTheme: CardThemeData(
          elevation: 0,
          color: const Color(0xFF0B1D3D),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: Color(0xFF1E3A8A)),
          ),
        ),
      ),
      home: auth.isAuthenticated ? const MainShell() : const SplashAuthScreen(),
    );
  }
}
