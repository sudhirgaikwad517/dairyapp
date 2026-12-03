import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { ContentCard, ProseContent } from "@/components/layout/ContentCard";
import { PageHero } from "@/components/layout/PageHero";
import { SiteShell } from "@/components/layout/SiteShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CONTACT } from "@/lib/site-data";

type Status = { kind: "idle" } | { kind: "sending" } | { kind: "done" } | { kind: "error"; message: string };

/**
 * Account deletion page (Google Play requires a web link where users can
 * delete their account). Checks the mobile number and password, then calls
 * the same endpoint as the app's Delete Account button.
 */
export function DeleteAccountPage() {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setStatus({ kind: "sending" });
    try {
      const res = await fetch("/api/v1/auth/delete-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneOrEmail: phone.trim(), password }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success !== false) {
        setStatus({ kind: "done" });
        setPassword("");
      } else {
        setStatus({
          kind: "error",
          message: json?.message || json?.error?.message || "Could not delete the account. Please try again.",
        });
      }
    } catch {
      setStatus({ kind: "error", message: "Network error. Please check your internet and try again." });
    }
  }

  return (
    <SiteShell>
      <PageHero title="Delete Your Account" subtitle="Shrishti Dairy Farm website and Android app" />
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-12">
        <ContentCard>
          <ProseContent>
            <div>
              <h2 className="mb-2 font-display text-lg font-bold text-foreground">In the app</h2>
              <p>
                Open the Shrishti Dairy Farm app, tap the <strong>Menu</strong> (☰), then <strong>Delete Account</strong>,
                and confirm with your password. Or use the form below with the mobile number and password you log in with.
              </p>
            </div>
            <div>
              <h2 className="mb-2 font-display text-lg font-bold text-foreground">What gets deleted</h2>
              <p>
                Your name, mobile number, email, password, saved delivery addresses and profile details are erased right
                away. Your active subscriptions are cancelled and you are logged out on every device. You can sign up
                again later with the same number as a new customer.
              </p>
            </div>
            <div>
              <h2 className="mb-2 font-display text-lg font-bold text-foreground">What we keep</h2>
              <p>
                Past orders, invoices and payment records are kept without your name or contact details, because Indian
                tax law requires billing records to be kept. Any wallet balance is lost when the account is deleted, so
                please call us on +91 {CONTACT.phones[0]} for a refund first. See our{" "}
                <Link to="/privacy-policy" className="text-primary hover:underline">
                  Privacy Policy
                </Link>{" "}
                for details.
              </p>
            </div>
          </ProseContent>
        </ContentCard>

        <ContentCard>
          {status.kind === "done" ? (
            <div className="space-y-2 text-center">
              <h2 className="font-display text-xl font-bold text-foreground">Your account has been deleted</h2>
              <p className="text-muted-foreground">Thank you for being a Shrishti Dairy Farm customer.</p>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <h2 className="font-display text-xl font-bold text-foreground">Delete my account</h2>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-foreground">Mobile number</span>
                <Input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="username"
                  placeholder="10-digit mobile number"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-foreground">Password</span>
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
              <label className="flex items-start gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I understand my account and subscriptions will be deleted and this cannot be undone.
              </label>
              {status.kind === "error" && <p className="text-sm font-medium text-destructive">{status.message}</p>}
              <Button
                type="submit"
                variant="destructive"
                className="w-full"
                disabled={!confirmed || !phone.trim() || !password || status.kind === "sending"}
              >
                {status.kind === "sending" ? "Deleting…" : "Delete my account"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Forgot your password? Call or WhatsApp us on +91 {CONTACT.phones[0]} and we will delete the account for you.
              </p>
            </form>
          )}
        </ContentCard>
      </div>
    </SiteShell>
  );
}
