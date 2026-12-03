import { Link } from "react-router-dom";
import { CheckCircle2, Heart } from "lucide-react";

import { ContentCard } from "@/components/layout/ContentCard";
import { PageHero } from "@/components/layout/PageHero";
import { SiteShell } from "@/components/layout/SiteShell";
import { useSubscriptionPrices } from "@/hooks/use-subscription-prices";


export function SubscriptionPage() {
  const { prices, loading } = useSubscriptionPrices();

  return (
    <SiteShell>
      <PageHero
        eyebrow="Subscribe"
        title="Subscribe"
        subtitle="Farm-fresh milk delivered to your door every morning before 7 am."
      />
      <div className="mx-auto max-w-4xl px-4 py-12 space-y-8">
        <ContentCard>
          <div className="flex items-center gap-2 mb-4">
            <Heart className="h-6 w-6 text-primary" />
            <h2 className="font-display text-xl font-bold">How it works</h2>
          </div>
          <ol className="space-y-3 text-sm text-muted-foreground list-decimal list-inside">
            <li>Choose your milk and add subscription items to cart.</li>
            <li>Complete checkout with your delivery address.</li>
            <li>Enjoy fresh milk every morning for 30 days.</li>
            <li>Renew, pause, or cancel before the next billing cycle.</li>
          </ol>
        </ContentCard>
        {loading ? (
          <p className="text-center text-sm text-muted-foreground">Loading prices…</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {prices.map((plan) => (
              <ContentCard key={plan.id}>
                <div className="flex h-full flex-col">
                  <h3 className="font-semibold text-foreground">{plan.name}</h3>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-sm text-muted-foreground">from</span>
                    <span className="text-2xl font-extrabold text-primary tabular-nums">₹{plan.from}</span>
                    {plan.size && <span className="text-sm text-muted-foreground">/ {plan.size}</span>}
                  </div>
                  {plan.sizes && (
                    <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                      Available in {plan.sizes}
                    </p>
                  )}
                </div>
              </ContentCard>
            ))}
          </div>
        )}
        <div className="text-center">
          <Link
            to="/products"
            className="inline-flex rounded-full bg-primary text-primary-foreground px-6 py-3 text-sm font-semibold hover:bg-primary/90"
          >
            Start Subscription
          </Link>
        </div>
      </div>
    </SiteShell>
  );
}
