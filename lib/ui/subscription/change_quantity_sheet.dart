import 'package:dairy_app/framework/controller/subscription/subscription_controller.dart';
import 'package:dairy_app/framework/repository/subscription/subscription_repository.dart';
import 'package:dairy_app/ui/utils/theme/app_colors.dart';
import 'package:dairy_app/ui/utils/theme/text_styles.dart';
import 'package:dairy_app/ui/utils/widgets/common_text.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

String formatDay(String date) => DateFormat('EEE, dd MMM').format(DateTime.parse(date));

String formatDays(String from, String to) => from == to ? formatDay(from) : '${formatDay(from)} to ${formatDay(to)}';

enum _When { nextDay, someDays, always }

/// Asks how much the customer wants, and whether for the next day, some days or always.
/// Closes with the message to show once it is saved.
class ChangeQuantitySheet extends ConsumerStatefulWidget {
  final SubscriptionModel subscription;

  const ChangeQuantitySheet({super.key, required this.subscription});

  static Future<String?> show(BuildContext context, SubscriptionModel subscription) => showModalBottomSheet<String>(
        context: context,
        isScrollControlled: true,
        backgroundColor: AppColors.clrWhiteFFFFFF,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
        builder: (_) => ChangeQuantitySheet(subscription: subscription),
      );

  @override
  ConsumerState<ChangeQuantitySheet> createState() => _ChangeQuantitySheetState();
}

class _ChangeQuantitySheetState extends ConsumerState<ChangeQuantitySheet> {
  late final DayChanges? _days = widget.subscription.dayChanges;
  late _When _when = _days != null ? _When.nextDay : _When.always;
  DateTimeRange? _range;
  late double _quantity = _current;
  bool _saving = false;
  String? _error;

  double get _step => _when == _When.always ? 1 : 1 / _days!.packets;
  double get _current => switch (_when) {
        _When.nextDay => _days!.nextQuantity,
        _When.someDays => _days!.planQuantity,
        _When.always => (widget.subscription.pendingQuantity ?? widget.subscription.quantity).toDouble(),
      };

  /// Some of the chosen days may already differ from the plan, so there any quantity can be saved.
  bool get _canSave => _when == _When.someDays ? _range != null : _quantity != _current;

  Future<void> _choose(_When when) async {
    DateTimeRange? range;
    if (when == _When.someDays) {
      range = await showDateRangePicker(
        context: context,
        firstDate: DateTime.parse(_days!.earliest),
        lastDate: DateTime.parse(_days.latest),
        initialDateRange: _range,
        helpText: 'Choose days',
        saveText: 'Done',
      );
      if (range == null || !mounted) return;
    }
    setState(() {
      if (when != _when) {
        _when = when;
        _quantity = _current;
      }
      _range = range ?? _range;
      _error = null;
    });
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    final controller = ref.read(subscriptionProvider);
    final id = widget.subscription.id;
    String? failure;
    String? done;

    if (_when != _When.always) {
      final day = DateFormat('yyyy-MM-dd');
      final from = _when == _When.nextDay ? _days!.earliest : day.format(_range!.start);
      final to = _when == _When.nextDay ? from : day.format(_range!.end);
      failure = await controller.changeDays(id, from, to, _quantity);
      done = 'Saved: ${formatQuantity(_quantity)} on ${formatDays(from, to)} only';
    } else {
      var result = await controller.changeQuantity(id, _quantity.toInt());
      if (result.confirmCharge != null) {
        if (!mounted) return;
        final agreed = await _askToPay(result);
        if (!agreed) {
          if (mounted) setState(() => _saving = false);
          return;
        }
        result = await controller.changeQuantity(id, _quantity.toInt(), confirmCharge: result.confirmCharge);
      }
      failure = result.error ?? result.message;
      done = 'Saved: ${formatQuantity(_quantity)} from ${result.effectiveFrom == null ? 'the next delivery' : formatDay(result.effectiveFrom!)}';
    }

    if (!mounted) return;
    if (failure == null) {
      Navigator.pop(context, done);
    } else {
      setState(() {
        _saving = false;
        _error = failure;
      });
    }
  }

  Future<bool> _askToPay(QuantityChangeResult result) async =>
      await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: Text('Pay ₹${result.confirmCharge} from wallet?'),
          content: Text(result.message ?? 'This change costs more for the rest of your plan.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Not now')),
            TextButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Pay and change')),
          ],
        ),
      ) ??
      false;

  @override
  Widget build(BuildContext context) {
    final subscription = widget.subscription;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            CommonText(data: 'Change quantity', style: TextStyles.bold.copyWith(fontSize: 18, color: AppColors.clr101828)),
            const SizedBox(height: 4),
            CommonText(
              data: '${subscription.productName} · ${subscription.size}',
              style: TextStyles.regular.copyWith(fontSize: 13, color: AppColors.clrGrey757575),
            ),
            const SizedBox(height: 16),
            if (_days != null) ...[
              _choice(_When.nextDay, 'Only ${formatDay(_days.earliest)}', 'Your plan stays the same after that'),
              const SizedBox(height: 8),
              _choice(
                _When.someDays,
                _range == null
                    ? 'Choose days'
                    : formatDays(_range!.start.toIso8601String(), _range!.end.toIso8601String()),
                _range == null ? '2, 3 or more days from the calendar' : 'Tap to choose other days',
              ),
              const SizedBox(height: 8),
              _choice(_When.always, 'Every delivery', 'Changes your plan from the next delivery'),
              const SizedBox(height: 16),
            ],
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                _stepButton(Icons.remove_rounded, 'Less', _quantity > _step ? () => setState(() => _quantity -= _step) : null),
                SizedBox(
                  width: 90,
                  child: CommonText(
                    data: formatQuantity(_quantity),
                    textAlign: TextAlign.center,
                    style: TextStyles.bold.copyWith(fontSize: 26, color: AppColors.clr101828),
                  ),
                ),
                _stepButton(Icons.add_rounded, 'More', () => setState(() => _quantity += _step)),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              CommonText(data: _error!, style: TextStyles.medium.copyWith(fontSize: 13, color: AppColors.clrRedD32F2F)),
            ],
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.clr6156F1,
                  foregroundColor: AppColors.clrWhiteFFFFFF,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: _saving || !_canSave ? null : _save,
                child: Text(_saving ? 'Saving...' : 'Save'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _choice(_When when, String title, String subtitle) {
    final selected = _when == when;
    return Semantics(
      button: true,
      selected: selected,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: _saving || (selected && when != _When.someDays) ? null : () => _choose(when),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: selected ? AppColors.clr6156F1 : AppColors.grayEAECF0, width: selected ? 2 : 1),
          ),
          child: Row(
            children: [
              Icon(
                selected ? Icons.radio_button_checked : Icons.radio_button_off,
                size: 20,
                color: selected ? AppColors.clr6156F1 : AppColors.clrGrey757575,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    CommonText(data: title, style: TextStyles.bold.copyWith(fontSize: 14, color: AppColors.clr101828)),
                    CommonText(data: subtitle, style: TextStyles.regular.copyWith(fontSize: 12, color: AppColors.clrGrey757575)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _stepButton(IconData icon, String tooltip, VoidCallback? onPressed) => IconButton.outlined(
        tooltip: tooltip,
        onPressed: _saving ? null : onPressed,
        icon: Icon(icon),
      );
}
