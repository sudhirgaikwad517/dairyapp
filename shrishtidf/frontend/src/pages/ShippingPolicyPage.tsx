import { PolicyPage } from "@/components/layout/PolicyPage";
import { SHIPPING_POLICY } from "@/lib/page-content";

export function ShippingPolicyPage() {
  return <PolicyPage slug="shipping_policy" title="Shipping & Delivery" fallback={SHIPPING_POLICY} />;
}
