import 'package:dairy_app/ui/update/update_prompt.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:in_app_update/in_app_update.dart';

AppUpdateInfo info(UpdateAvailability a, {bool immediate = true}) => AppUpdateInfo(
      updateAvailability: a,
      immediateUpdateAllowed: immediate,
      immediateAllowedPreconditions: null,
      flexibleUpdateAllowed: true,
      flexibleAllowedPreconditions: null,
      availableVersionCode: 8,
      installStatus: InstallStatus.unknown,
      packageName: 'x',
      clientVersionStalenessDays: null,
      updatePriority: 0,
    );

void main() {
  late int updates, stores;
  late DateTime now;
  late GlobalKey<NavigatorState> nav;

  UpdatePrompt make(AppUpdateInfo i, {AppUpdateResult result = AppUpdateResult.success, bool fail = false}) =>
      UpdatePrompt(
        check: () async => fail ? throw Exception('not from Play') : i,
        update: () async {
          updates++;
          return result;
        },
        openStore: () async => stores++,
        now: () => now,
      );

  setUp(() {
    updates = stores = 0;
    now = DateTime(2027, 1, 2, 9);
    nav = GlobalKey();
  });

  Future<void> pump(WidgetTester t) =>
      t.pumpWidget(MaterialApp(navigatorKey: nav, home: const Scaffold(body: Text('home'))));

  final title = find.text('New update available');

  testWidgets('update available: popup, then Google update', (t) async {
    await pump(t);
    make(info(UpdateAvailability.updateAvailable)).onStart(nav.currentState);
    await t.pumpAndSettle();
    expect(title, findsOneWidget);
    await t.tap(find.text('Update now'));
    await t.pumpAndSettle();
    expect(title, findsNothing);
    expect((updates, stores), (1, 0));
  });

  testWidgets('no update, or no answer from Play: no popup', (t) async {
    await pump(t);
    make(info(UpdateAvailability.updateNotAvailable)).onStart(nav.currentState);
    make(info(UpdateAvailability.updateAvailable), fail: true).onStart(nav.currentState);
    await t.pumpAndSettle();
    expect(title, findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('update fails or is not allowed: Play Store opens', (t) async {
    await pump(t);
    for (final p in [
      make(info(UpdateAvailability.updateAvailable), result: AppUpdateResult.inAppUpdateFailed),
      make(info(UpdateAvailability.updateAvailable, immediate: false)),
    ]) {
      p.onStart(nav.currentState);
      await t.pumpAndSettle();
      await t.tap(find.text('Update now'));
      await t.pumpAndSettle();
    }
    expect((updates, stores), (1, 2));
  });

  testWidgets('customer says no on the Google screen: store does not open', (t) async {
    await pump(t);
    make(info(UpdateAvailability.updateAvailable), result: AppUpdateResult.userDeniedUpdate)
        .onStart(nav.currentState);
    await t.pumpAndSettle();
    await t.tap(find.text('Update now'));
    await t.pumpAndSettle();
    expect((updates, stores), (1, 0));
  });

  testWidgets('Later: quiet for 12 hours, and never over an inner screen', (t) async {
    await pump(t);
    final p = make(info(UpdateAvailability.updateAvailable));
    await p.onResume(nav.currentState); // still on the opening screen
    await t.pumpAndSettle();
    expect(title, findsNothing);
    p.onStart(nav.currentState);
    await t.pumpAndSettle();
    await t.tap(find.text('Later'));
    await t.pumpAndSettle();
    expect((updates, stores), (0, 0));
    now = now.add(const Duration(hours: 11));
    p.onResume(nav.currentState);
    await t.pumpAndSettle();
    expect(title, findsNothing);
    now = now.add(const Duration(hours: 2));
    nav.currentState!.push(MaterialPageRoute(builder: (_) => const Scaffold(body: Text('checkout'))));
    await t.pumpAndSettle();
    p.onResume(nav.currentState);
    await t.pumpAndSettle();
    expect(title, findsNothing);
    nav.currentState!.pop();
    await t.pumpAndSettle();
    p.onResume(nav.currentState);
    await t.pumpAndSettle();
    expect(title, findsOneWidget);
  });

  testWidgets('fits a small phone with large text', (t) async {
    t.view.physicalSize = const Size(320, 480);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      navigatorKey: nav,
      builder: (c, w) => MediaQuery(
        data: MediaQuery.of(c).copyWith(textScaler: const TextScaler.linear(1.6)),
        child: w!,
      ),
      home: const Scaffold(),
    ));
    make(info(UpdateAvailability.updateAvailable)).onStart(nav.currentState);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(title, findsOneWidget);
  });
}
