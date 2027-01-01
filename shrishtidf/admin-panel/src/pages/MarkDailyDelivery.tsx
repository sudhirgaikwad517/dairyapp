import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/Card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/Table';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Check, ClipboardCheck, Eye, Save, Undo2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-500 mb-1">{label}</label>
      {children}
    </div>
  );
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

type EditState = { quantityOrdered: string; quantityDelivered: string; remark: string; bottlesCollected: string };

const SHOW: Record<string, (r: any) => boolean> = {
  all: () => true,
  unmarked: (r) => !r.recordId,
  marked: (r) => !!r.recordId
};

const rupees = (n: number) => `${n < 0 ? '-' : ''}₹${Math.abs(n)}`;

export default function MarkDailyDelivery() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({ date: todayStr(), deliveryBoyId: '', hubId: '', city: '' });
  const [applied, setApplied] = useState(filters);
  const [show, setShow] = useState('all');
  // Only what was typed and not saved yet, so saving one row keeps the others' changes.
  const [edits, setEdits] = useState<Record<string, Partial<EditState>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const { data: deliveryBoys = [] } = useQuery({ queryKey: ['deliveryBoysLite'], queryFn: async () => (await api.get('/admin/delivery-boys')).data.data });
  const { data: hubs = [] } = useQuery({ queryKey: ['hubsLite'], queryFn: async () => (await api.get('/admin/hubs')).data.data });

  const { data: rows = [], isLoading, isFetching } = useQuery({
    queryKey: ['dailyDeliveries', applied],
    queryFn: async () => {
      const params: Record<string, string> = { date: applied.date };
      if (applied.deliveryBoyId) params.deliveryBoyId = applied.deliveryBoyId;
      if (applied.hubId) params.hubId = applied.hubId;
      if (applied.city) params.city = applied.city;
      return (await api.get('/admin/logistics/daily-deliveries', { params })).data.data;
    }
  });

  const isFuture = applied.date > todayStr();
  const shown = rows.filter(SHOW[show]);
  const unmarkedCount = shown.filter((r: any) => !r.recordId).length;

  const valuesOf = (r: any): EditState => ({
    quantityOrdered: String(r.quantityOrdered),
    quantityDelivered: String(r.quantityDelivered),
    remark: r.remark || '',
    bottlesCollected: String(r.bottlesCollected || 0),
    ...edits[r.subscriptionId]
  });
  const edit = (r: any, change: Partial<EditState>) =>
    setEdits((prev) => ({ ...prev, [r.subscriptionId]: { ...prev[r.subscriptionId], ...change } }));

  const handleView = () => {
    setEdits({});
    setError('');
    setApplied(filters);
    queryClient.invalidateQueries({ queryKey: ['dailyDeliveries'] });
  };

  /** Runs one save at a time; `ids` are the rows whose typed values it stores. */
  const run = async (key: string, ids: string[], action: () => Promise<unknown>) => {
    setBusy(key);
    setError('');
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ['dailyDeliveries'] });
      setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.includes(id))));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const save = (key: string, toSave: any[]) =>
    run(key, toSave.map((r) => r.subscriptionId), () =>
      api.post('/admin/logistics/daily-deliveries', {
        date: applied.date,
        deliveries: toSave.map((r) => {
          const e = valuesOf(r);
          return {
            subscriptionId: r.subscriptionId,
            productId: r.productId,
            variantId: r.variantId,
            deliveryBoyId: r.deliveryBoyId,
            quantityOrdered: r.quantityOrdered,
            quantityDelivered: Number(e.quantityDelivered),
            remark: e.remark,
            bottlesCollected: Number(e.bottlesCollected)
          };
        })
      })
    );

  const handleSaveAll = () => {
    if (unmarkedCount > 0 && !window.confirm(
      `${unmarkedCount} deliveries are not marked yet. Mark them all as delivered? Postpaid customers' wallets will be charged.`
    )) return;
    save('all', shown);
  };

  const saveDayQuantity = (r: any) =>
    run(r.subscriptionId, [r.subscriptionId], () =>
      api.post('/admin/logistics/daily-deliveries/day-quantity', {
        date: applied.date,
        subscriptionId: r.subscriptionId,
        quantity: Number(valuesOf(r).quantityOrdered)
      })
    );

  const unmark = (r: any) =>
    run(r.subscriptionId, [r.subscriptionId], () => api.post(`/admin/logistics/daily-deliveries/${r.recordId}/unmark`));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-bold tracking-tight text-gray-900 flex items-center gap-2">
          <ClipboardCheck className="text-blue-600" /> Mark Daily Delivery
        </h2>
        <p className="text-gray-500 mt-1">Record what was actually delivered against each subscription for a given day. If the pending bottle count is negative, it is adjusted the next time you mark this customer's delivery.</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-lg">Filters</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 items-end border-t border-gray-100 pt-4">
          <Field label="Date">
            <Input type="date" value={filters.date} onChange={(e) => setFilters((f) => ({ ...f, date: e.target.value }))} />
          </Field>
          <Field label="Delivery Boy">
            <Select value={filters.deliveryBoyId} onChange={(e) => setFilters((f) => ({ ...f, deliveryBoyId: e.target.value }))}>
              <option value="">All Delivery Boys</option>
              {deliveryBoys.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <Field label="Hub">
            <Select value={filters.hubId} onChange={(e) => setFilters((f) => ({ ...f, hubId: e.target.value }))}>
              <option value="">Select Hub</option>
              {hubs.map((h: any) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          </Field>
          <Field label="City">
            <Input value={filters.city} onChange={(e) => setFilters((f) => ({ ...f, city: e.target.value }))} />
          </Field>
          <div className="flex items-center gap-4">
            <Select aria-label="Show" className="min-w-36" value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="all">All deliveries</option>
              <option value="unmarked">Not marked yet</option>
              <option value="marked">Marked</option>
            </Select>
            <Button onClick={handleView} className="gap-2"><Eye size={16} /> View</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Deliveries for {applied.date}</CardTitle>
          <CardDescription>
            {isLoading || isFetching ? 'Loading...' : `${shown.length} deliveries, ${unmarkedCount} not marked yet`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isFuture && (
            <p className="mb-3 rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-800">
              This day has not come yet. You can change a customer's quantity for this day only (half or double, for example); the plan stays the same.
            </p>
          )}
          {error && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Hub</TableHead>
                  <TableHead>Delivery Boy</TableHead>
                  <TableHead>Delivery Mode</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Ordered Qty</TableHead>
                  {!isFuture && (
                    <>
                      <TableHead>Delivered Qty</TableHead>
                      <TableHead>Pending</TableHead>
                      <TableHead>Remark</TableHead>
                      <TableHead>Collect Bottle</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Mark</TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r: any) => {
                  const e = valuesOf(r);
                  const pending = r.quantityOrdered - Number(e.quantityDelivered || 0);
                  const changed = e.quantityOrdered !== String(r.quantityOrdered);
                  const canChangeDay = !r.recordId && applied.date >= todayStr();
                  const saving = busy === r.subscriptionId;
                  return (
                    <TableRow key={r.subscriptionId}>
                      <TableCell>
                        <span className="font-medium text-gray-900 block">{r.customerName}</span>
                        <span className="text-xs text-gray-500 block">{r.address}</span>
                        <span className="text-xs text-gray-500">
                          <span className="capitalize">{r.customerType}</span> · Wallet{' '}
                          <span className={`whitespace-nowrap ${r.walletBalance < 0 ? 'font-semibold text-red-600' : ''}`}>{rupees(r.walletBalance)}</span>
                        </span>
                      </TableCell>
                      <TableCell className="text-gray-700">{r.hub || '—'}</TableCell>
                      <TableCell className="text-gray-700">{r.deliveryBoy || '—'}</TableCell>
                      <TableCell className="text-gray-700">{r.deliveryMode || '—'}</TableCell>
                      <TableCell className="text-gray-700">{r.productName}</TableCell>
                      <TableCell className="text-gray-700">
                        {canChangeDay ? (
                          <div className="flex items-center gap-2">
                            <Input
                              type="number" min={1 / r.packets} step={1 / r.packets} className="w-20"
                              aria-label={`Quantity for ${r.customerName}`}
                              value={e.quantityOrdered}
                              onChange={(ev) => edit(r, { quantityOrdered: ev.target.value })}
                            />
                            {changed && (
                              <Button size="sm" disabled={busy !== null} onClick={() => saveDayQuantity(r)}>
                                {saving ? 'Saving...' : 'Save for this day'}
                              </Button>
                            )}
                          </div>
                        ) : r.quantityOrdered}
                        {r.planQuantity !== null && r.planQuantity !== r.quantityOrdered && (
                          <span className="block text-xs text-amber-700">Plan: {r.planQuantity}. This day only.</span>
                        )}
                      </TableCell>
                      {!isFuture && (
                        <>
                          <TableCell>
                            <Input
                              type="number" step={1 / r.packets} min="0" className="w-20"
                              aria-label={`Delivered to ${r.customerName}`}
                              value={e.quantityDelivered}
                              onChange={(ev) => edit(r, { quantityDelivered: ev.target.value })}
                            />
                          </TableCell>
                          <TableCell className={pending < 0 ? 'text-amber-600' : 'text-gray-700'}>{pending}</TableCell>
                          <TableCell>
                            <Input className="w-32" value={e.remark} onChange={(ev) => edit(r, { remark: ev.target.value })} />
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number" className="w-20"
                              value={e.bottlesCollected}
                              onChange={(ev) => edit(r, { bottlesCollected: ev.target.value })}
                            />
                          </TableCell>
                          <TableCell>
                            {!r.recordId ? <Badge variant="outline">Pending</Badge>
                              : r.quantityDelivered > 0 ? <Badge variant="success">Delivered</Badge>
                              : <Badge variant="destructive">Not delivered</Badge>}
                          </TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-2">
                              {(!r.recordId || edits[r.subscriptionId]) && (
                                <Button size="sm" disabled={busy !== null || changed} onClick={() => save(r.subscriptionId, [r])} className="gap-1">
                                  <Check size={14} /> {saving ? 'Saving...' : r.recordId ? 'Update' : 'Mark'}
                                </Button>
                              )}
                              {r.recordId && (
                                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => unmark(r)} className="gap-1">
                                  <Undo2 size={14} /> Unmark
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  );
                })}
                {shown.length === 0 && !isLoading && (
                  <TableRow><TableCell colSpan={12} className="text-center py-6 text-gray-500">No deliveries due for this date and filters.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          {shown.length > 0 && !isFuture && (
            <div className="flex justify-end mt-4">
              <Button onClick={handleSaveAll} disabled={busy !== null} className="gap-2"><Save size={16} /> {busy === 'all' ? 'Saving...' : 'Save all'}</Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
