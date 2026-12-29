type Address = { flat_no?: string | null; society_name?: string | null; landmark?: string | null; address?: string | null };

/** Imported customers often have only the free-text address, so fall back to it. */
export function customerAddress(c: Address): string {
  const parts = [c.flat_no, c.society_name, c.landmark].filter(Boolean);
  return c.society_name ? parts.join(', ') : c.address || parts.join(', ') || 'No address';
}

/** Quantity counts packs of the variant's size: "2 × 500 ml". */
export function quantityLabel(qty: number | string, variant?: { size_label: string } | null): string {
  return variant ? `${Number(qty)} × ${variant.size_label}` : String(Number(qty));
}
