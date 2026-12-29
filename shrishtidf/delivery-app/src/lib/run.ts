export type DeliveryItem = {
  /** Changes from the subscription's id to the record's once marked; use subscription_id as the key. */
  id: string;
  subscription_id: string;
  customer_id: string;
  customers: {
    name: string | null;
    phone: string | null;
    address: string | null;
    flat_no: string | null;
    society_name: string | null;
    landmark: string | null;
    latitude: string | null;
    longitude: string | null;
  };
  products: { name: string } | null;
  product_variants: { size_label: string } | null;
  quantity_ordered: number | string;
  quantity_delivered: number | string;
  status: 'pending' | 'delivered' | 'skipped' | 'damaged' | 'not_delivered';
  remark: string | null;
};

export type Stop = { customerId: string; customer: DeliveryItem['customers']; items: DeliveryItem[] };

export type Mark = { item: DeliveryItem; status: 'delivered' | 'skipped' | 'damaged'; quantity: number; remark: string };

/** One stop per customer, in route order, however many products they take. */
export function groupByCustomer(items: DeliveryItem[]): Stop[] {
  const stops = new Map<string, Stop>();
  for (const item of items) {
    const stop = stops.get(item.customer_id);
    if (stop) stop.items.push(item);
    else stops.set(item.customer_id, { customerId: item.customer_id, customer: item.customers, items: [item] });
  }
  return [...stops.values()];
}
