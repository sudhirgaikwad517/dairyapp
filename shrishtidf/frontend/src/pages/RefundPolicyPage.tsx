import { PolicyPage } from "@/components/layout/PolicyPage";
import { REFUND_POLICY } from "@/lib/page-content";

export function RefundPolicyPage() {
  return <PolicyPage slug="refund_policy" title="Refund & Cancellation" fallback={REFUND_POLICY} />;
}
