import { PolicyPage } from "@/components/layout/PolicyPage";
import { TERMS_CONDITIONS } from "@/lib/page-content";

export function TermsPage() {
  return <PolicyPage slug="terms" title="Terms & Conditions" fallback={TERMS_CONDITIONS} />;
}
