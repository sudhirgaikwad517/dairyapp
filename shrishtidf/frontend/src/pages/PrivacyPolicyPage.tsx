import { PolicyPage } from "@/components/layout/PolicyPage";
import { PRIVACY_POLICY } from "@/lib/page-content";

export function PrivacyPolicyPage() {
  return <PolicyPage slug="privacy_policy" title="Privacy Policy" fallback={PRIVACY_POLICY} />;
}
