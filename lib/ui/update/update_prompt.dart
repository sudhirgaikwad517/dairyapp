import 'package:dairy_app/ui/utils/theme/app_colors.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:in_app_update/in_app_update.dart';
import 'package:url_launcher/url_launcher.dart';

/// Asks the customer to update when Google Play has a newer version.
///
/// Google Play itself says whether there is one, so nothing has to be set on
/// our server after a release. A copy not installed from Play (and the browser
/// app) gets no answer and never shows the popup.
class UpdatePrompt {
  UpdatePrompt({
    Future<AppUpdateInfo> Function()? check,
    Future<AppUpdateResult> Function()? update,
    Future<void> Function()? openStore,
    DateTime Function()? now,
  })  : _check = check ?? InAppUpdate.checkForUpdate,
        _update = update ?? InAppUpdate.performImmediateUpdate,
        _openStore = openStore ?? _openPlayStore,
        _now = now ?? DateTime.now;

  static final instance = UpdatePrompt();

  /// After "Later", an app left open asks again only after this long.
  /// A fresh start always asks.
  static const askAgainAfter = Duration(hours: 12);

  final Future<AppUpdateInfo> Function() _check;
  final Future<AppUpdateResult> Function() _update;
  final Future<void> Function() _openStore;
  final DateTime Function() _now;

  bool _started = false;
  bool _busy = false;
  DateTime? _askedAt;

  /// The opening screen is over: ask now if there is an update.
  Future<void> onStart(NavigatorState? navigator) {
    _started = true;
    return _ask(navigator);
  }

  /// The app came back to the front. Never interrupts an inner screen, such as
  /// a customer coming back to checkout from their payment app.
  Future<void> onResume(NavigatorState? navigator) async {
    if (!_started || navigator == null || navigator.canPop()) return;
    final askedAt = _askedAt;
    if (askedAt != null && _now().difference(askedAt) < askAgainAfter) return;
    await _ask(navigator);
  }

  Future<void> _ask(NavigatorState? navigator) async {
    if (_busy || kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    _busy = true;
    try {
      final info = await _check();
      // An update that was started and then left half way carries on
      if (info.updateAvailability == UpdateAvailability.developerTriggeredUpdateInProgress) {
        await _update();
        return;
      }
      if (info.updateAvailability != UpdateAvailability.updateAvailable) return;
      if (navigator == null || !navigator.mounted) return;

      _askedAt = _now();
      final yes = await showDialog<bool>(
        context: navigator.context,
        barrierDismissible: false,
        builder: (_) => const UpdateDialog(),
      );
      if (yes != true) return;
      await _startUpdate(info);
    } catch (e) {
      // No Play Store, no network, not installed from Play: carry on as usual
      debugPrint('Update check skipped: $e');
    } finally {
      _busy = false;
    }
  }

  Future<void> _startUpdate(AppUpdateInfo info) async {
    if (info.immediateUpdateAllowed) {
      try {
        final result = await _update();
        if (result != AppUpdateResult.inAppUpdateFailed) return;
      } catch (e) {
        debugPrint('In-app update failed: $e');
      }
    }
    await _openStore();
  }

  static Future<void> _openPlayStore() async {
    await launchUrl(
      Uri.parse('https://play.google.com/store/apps/details?id=com.shrishtidairyfarm.customer'),
      mode: LaunchMode.externalApplication,
    );
  }
}

class UpdateDialog extends StatelessWidget {
  const UpdateDialog({super.key});

  static const _brandBlue = Color(0xFF1A3D72);

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      scrollable: true,
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      icon: const CircleAvatar(
        radius: 32,
        backgroundColor: Color(0xFFE8F0FA),
        child: Icon(Icons.system_update, size: 32, color: _brandBlue),
      ),
      title: const Text('New update available', textAlign: TextAlign.center),
      content: const Text(
        'A new version of the Shrishti Dairy Farm app is ready. Update now to get the latest features.',
        textAlign: TextAlign.center,
        style: TextStyle(color: AppColors.gray667085, height: 1.4),
      ),
      actionsAlignment: MainAxisAlignment.center,
      actions: [
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: _brandBlue,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Update now'),
          ),
        ),
        SizedBox(
          width: double.infinity,
          child: TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Later', style: TextStyle(color: AppColors.gray667085)),
          ),
        ),
      ],
    );
  }
}
