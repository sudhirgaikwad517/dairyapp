import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { Input } from '../components/ui/Input';
import { RefreshCcw, Eye, Save } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import CustomerPicker from '../components/CustomerPicker';

export default function ChangeRequest() {
  const [customer, setCustomer] = useState<any>(null);
  const [planId, setPlanId] = useState('');
  const [viewedPlanId, setViewedPlanId] = useState('');
  const [form, setForm] = useState({ quantity: '', variantId: '', frequency: '', deliveryModeId: '', customDetails: '' });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  const [when, setWhen] = useState<'always' | 'days'>('always');
  const [days, setDays] = useState({ from: '', to: '', quantity: '' });
  const queryClient = useQueryClient();

  const { data: plans = [] } = useQuery({
    queryKey: ['customerPlans', customer?.id],
    queryFn: async () => (await api.get(`/admin/subscriptions/customer/${customer.id}/plans`)).data.data,
    enabled: !!customer
  });

  const { data: subscription, isLoading: loadingSub } = useQuery({
    queryKey: ['subscriptionDetail', viewedPlanId],
    queryFn: async () => (await api.get(`/admin/subscriptions/${viewedPlanId}`)).data.data,
    enabled: !!viewedPlanId
  });

  const { data: product } = useQuery({
    queryKey: ['productForChange', subscription?.productId],
    queryFn: async () => (await api.get(`/admin/products/${subscription.productId}`)).data.data,
    enabled: !!subscription?.productId
  });

  const { data: deliveryModes = [] } = useQuery({
    queryKey: ['deliveryModesActive'],
    queryFn: async () => (await api.get('/admin/delivery-modes', { params: { activeOnly: 'true' } })).data.data
  });

  useEffect(() => {
    if (subscription) {
      setForm({
        quantity: String(subscription.pendingQuantity ?? subscription.qty),
        variantId: subscription.productId ? '' : '',
        frequency: subscription.frequency,
        deliveryModeId: '',
        customDetails: subscription.customDetails || ''
      });
      const first = subscription.dayChanges?.earliest || '';
      setDays((d) => (d.from ? d : { from: first, to: first, quantity: String(subscription.qty) }));
    }
  }, [subscription]);

  useEffect(() => {
    if (product && subscription) {
      const currentVariant = product.product_variants?.find((v: any) => v.size_label === subscription.packaging);
      setForm((f) => ({ ...f, variantId: currentVariant?.id || product.product_variants?.[0]?.id || '' }));
    }
  }, [product, subscription]);

  const handleView = () => {
    setWhen('always');
    setDays({ from: '', to: '', quantity: '' });
    queryClient.invalidateQueries({ queryKey: ['subscriptionDetail', planId] });
    setViewedPlanId(planId);
    setError('');
    setSuccess('');
  };

  const handleReset = () => {
    setCustomer(null);
    setPlanId('');
    setViewedPlanId('');
  };

  const handleSubmit = async () => {
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const res = await api.patch(`/admin/subscriptions/${viewedPlanId}/change-request`, {
        quantity: Number(form.quantity),
        variantId: form.variantId || undefined,
        frequency: form.frequency,
        deliveryModeId: form.deliveryModeId || undefined,
        customDetails: form.customDetails
      });
      setSuccess(`Change request accepted. It will take effect from ${res.data.data.effectiveFrom}.`);
      queryClient.invalidateQueries({ queryKey: ['subscriptionDetail', viewedPlanId] });
      queryClient.invalidateQueries({ queryKey: ['customerPlans'] });
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to submit change request.');
    } finally {
      setSaving(false);
    }
  };

  const saveDays = async (from: string, to: string, quantity: number) => {
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      await api.post(`/admin/subscriptions/${viewedPlanId}/day-quantity`, { from, to, quantity });
      setSuccess(`Saved: quantity ${quantity} ${from === to ? `on ${from}` : `from ${from} to ${to}`} only. The plan stays the same.`);
      await queryClient.invalidateQueries({ queryKey: ['subscriptionDetail', viewedPlanId] });
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to save the change.');
    } finally {
      setSaving(false);
    }
  };

  const dayChanges = subscription?.dayChanges;

  return (
    <div className="space-y-6">
      <h2 className="text-3xl font-bold tracking-tight text-gray-900 flex items-center gap-2">
        <RefreshCcw className="text-blue-600" /> Change Request
      </h2>

      <Card>
        <CardHeader><CardTitle className="text-lg">Select Plan</CardTitle></CardHeader>
        <CardContent className="space-y-4 border-t border-gray-100 pt-4">
          {!customer ? (
            <CustomerPicker onSelect={(c) => setCustomer(c)} />
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <p className="text-xs font-medium text-gray-500 mb-1">Customer</p>
                <p className="text-sm font-medium text-gray-900">{customer.code} - {customer.name}</p>
              </div>
              <div className="min-w-[280px]">
                <label className="block text-xs font-medium text-gray-500 mb-1">Plan</label>
                <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
                  <option value="">Select Plan</option>
                  {plans.map((p: any) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </Select>
              </div>
              <Button onClick={handleView} disabled={!planId} className="gap-2"><Eye size={16} /> View</Button>
              <Button variant="outline" onClick={handleReset}>Reset</Button>
            </div>
          )}
        </CardContent>
      </Card>

      {viewedPlanId && loadingSub && <div className="text-gray-500">Loading plan...</div>}

      {viewedPlanId && subscription && !loadingSub && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{subscription.productName}</CardTitle>
            <CardDescription>
              Current: {subscription.packaging}, Qty {subscription.qty}, {subscription.frequency}, ₹{subscription.rate}/unit
              {subscription.hasPendingChange && <span className="text-amber-600"> · {subscription.pendingQuantity ? `Quantity becomes ${subscription.pendingQuantity}` : 'A change is pending'} from {subscription.changeEffectiveDate ? String(subscription.changeEffectiveDate).slice(0, 10) : ''}</span>}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 border-t border-gray-100 pt-4">
            {error && <div className="sm:col-span-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-3">{error}</div>}
            {success && <div className="sm:col-span-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm px-4 py-3">{success}</div>}

            <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-6" role="radiogroup" aria-label="Change for">
              <label className="flex items-center gap-2 text-sm text-gray-800">
                <input type="radio" name="when" checked={when === 'always'} onChange={() => setWhen('always')} /> Every delivery (changes the plan)
              </label>
              <label className={`flex items-center gap-2 text-sm ${dayChanges ? 'text-gray-800' : 'text-gray-400'}`}>
                <input type="radio" name="when" disabled={!dayChanges} checked={when === 'days'} onChange={() => setWhen('days')} /> Only for some days (1, 2, 3 or more)
              </label>
            </div>

            {when === 'days' && dayChanges && (
              <>
                <div>
                  <label htmlFor="days-from" className="block text-xs font-medium text-gray-500 mb-1">First day</label>
                  <Input id="days-from" type="date" min={dayChanges.earliest} max={dayChanges.latest} value={days.from}
                    onChange={(e) => setDays((d) => ({ ...d, from: e.target.value, to: d.to < e.target.value ? e.target.value : d.to }))} />
                </div>
                <div>
                  <label htmlFor="days-to" className="block text-xs font-medium text-gray-500 mb-1">Last day</label>
                  <Input id="days-to" type="date" min={days.from} max={dayChanges.latest} value={days.to} onChange={(e) => setDays((d) => ({ ...d, to: e.target.value }))} />
                </div>
                <div>
                  <label htmlFor="days-quantity" className="block text-xs font-medium text-gray-500 mb-1">Quantity on these days</label>
                  <Input id="days-quantity" type="number" min={1 / dayChanges.packets} step={1 / dayChanges.packets} value={days.quantity}
                    onChange={(e) => setDays((d) => ({ ...d, quantity: e.target.value }))} />
                </div>
                <div className="sm:col-span-2 lg:col-span-3 space-y-3">
                  <Button onClick={() => saveDays(days.from, days.to, Number(days.quantity))} disabled={saving || !days.from || !days.to || !days.quantity} className="gap-2">
                    <Save size={16} /> {saving ? 'Saving...' : 'Save for these days'}
                  </Button>
                  {dayChanges.changes.map((c: any) => (
                    <div key={c.from} className="flex items-center gap-3 text-sm text-gray-700">
                      <span>{c.from === c.to ? c.from : `${c.from} to ${c.to}`}: quantity {c.quantity}</span>
                      <Button size="sm" variant="outline" disabled={saving} onClick={() => saveDays(c.from, c.to, dayChanges.planQuantity)}>Remove</Button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {when === 'always' && (<>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Packaging</label>
              <Select value={form.variantId} onChange={(e) => setForm((f) => ({ ...f, variantId: e.target.value }))}>
                {(product?.product_variants || []).map((v: any) => (
                  <option key={v.id} value={v.id}>{v.size_label}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Quantity</label>
              <Input type="number" min={1} value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Frequency</label>
              <Select value={form.frequency} onChange={(e) => setForm((f) => ({ ...f, frequency: e.target.value }))}>
                <option value="daily">Daily</option>
                <option value="alternate_days">Alternate Days</option>
                <option value="weekly">Weekly</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Delivery Type</label>
              <Select value={form.deliveryModeId} onChange={(e) => setForm((f) => ({ ...f, deliveryModeId: e.target.value }))}>
                <option value="">Keep current</option>
                {deliveryModes.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-gray-500 mb-1">Custom Details</label>
              <Input value={form.customDetails} onChange={(e) => setForm((f) => ({ ...f, customDetails: e.target.value }))} placeholder="Any delivery instructions or notes for this plan" />
            </div>

            <div className="sm:col-span-3">
              <Button onClick={handleSubmit} disabled={saving} className="gap-2"><Save size={16} /> {saving ? 'Submitting...' : 'Submit Change Request'}</Button>
              <p className="text-xs text-gray-500 mt-2">Quantity, packaging, frequency and delivery type changes take effect from the next available cutoff-safe date — today's or an already-locked-in delivery is never altered retroactively.</p>
            </div>
            </>)}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
