import { useEffect, useState } from "react";

import { getProductsList } from "@/lib/services/product.service";
import type { ProductCategory, ProductItem } from "@/lib/types";

export type SubscriptionPrice = {
  id: string;
  name: string;
  /** Lowest subscription price over the sizes sold, in rupees. */
  from: number;
  /** The size that lowest price is for, e.g. "500 ml". */
  size: string;
  /** All sizes, e.g. "500 ml & 1 L". */
  sizes: string;
};

function lowestPrice(product: ProductItem): SubscriptionPrice | null {
  const options = (product.variants?.length ? product.variants : [
    { sizeLabel: product.size, subscription: product.subscription, buyOnce: product.buyOnce },
  ])
    .map((v) => ({ size: v.sizeLabel, price: Number(v.subscription || v.buyOnce || 0) }))
    .filter((v) => v.price > 0);
  if (options.length === 0) return null;
  const cheapest = options.reduce((a, b) => (b.price < a.price ? b : a));
  const sizes = options.map((v) => v.size).filter(Boolean);
  return {
    id: product.id,
    name: product.name,
    from: cheapest.price,
    size: cheapest.size,
    sizes: sizes.length > 1 ? `${sizes.slice(0, -1).join(", ")} & ${sizes[sizes.length - 1]}` : sizes[0] ?? "",
  };
}

/**
 * "From ₹…" prices for every product that can be subscribed to, read from
 * the live catalog so the site never advertises a price the shop doesn't
 * charge. Empty until loaded (the built-in fallback catalog has old prices,
 * so it is never used here).
 */
export function useSubscriptionPrices() {
  const [prices, setPrices] = useState<SubscriptionPrice[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getProductsList()
      .then(({ data, source }) => {
        if (!active || source === "fallback") return;
        const items = (data.categories as ProductCategory[]).flatMap((c) => c.items);
        setPrices(
          items
            .filter((p) => p.allowSubscription !== false)
            .map(lowestPrice)
            .filter((p): p is SubscriptionPrice => p !== null),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { prices, loading };
}
