import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/Card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/Table';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Pencil } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';

type Due = {
  customerId: string; code: string; name: string | null; mobile: string; deliveryBoy: string | null;
  due: number; overLimit: boolean; state: 'running' | 'stopped' | 'none';
};

const rupees = (v: number) => `₹${v.toLocaleString('en-IN')}`;

export function usePostpaidDues(enabled = true) {
  return useQuery({
    queryKey: ['postpaidDues'],
    enabled,
    queryFn: async () => (await api.get('/admin/wallet/postpaid-dues')).data.data as { limit: number | null; rows: Due[] }
  });
}

/** The limit for postpaid dues, who has crossed it, and stopping or restarting their deliveries. */
export default function PostpaidDues() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading } = usePostpaidDues();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const run = async (key: string, action: () => Promise<string>) => {
    setError('');
    setSuccess('');
    setBusy(key);
    try {
      setSuccess(await action());
      await queryClient.invalidateQueries({ queryKey: ['postpaidDues'] });
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not save. Please try again.');
    } finally {
      setBusy('');
    }
  };

  const saveLimit = () => run('limit', async () => {
    const res = await api.patch('/admin/wallet/postpaid-limit', { limit: Number(draft) });
    setDraft(null);
    return `Limit saved: ${rupees(res.data.data.limit)}.`;
  });

  const change = (r: Due, action: 'stop' | 'start') => {
    const name = r.name || r.code;
    if (!window.confirm(action === 'stop' ? `Stop deliveries for ${name}? They owe ${rupees(r.due)}.` : `Start deliveries again for ${name}?`)) return;
    run(r.customerId, async () => {
      const res = await api.post(`/admin/wallet/postpaid-dues/${r.customerId}/${action}`);
      return `${name}: deliveries ${action === 'stop' ? 'stop' : 'start again'} from ${res.data.data.effectiveFrom}.`;
    });
  };

  const limit = data?.limit ?? null;
  const rows = data?.rows || [];
  const canSetLimit = can('low_wallet_balance_report', 'canUpdate');
  const canSwitch = can('subscriptions', 'canUpdate');

  return (
    <Card>
      <CardHeader className="sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1.5">
          <CardTitle className="text-lg">Postpaid dues</CardTitle>
          <CardDescription>
            Customers who owe the limit or more are listed here. Milk keeps going until you stop it.
          </CardDescription>
        </div>
        {draft === null ? (
          <div className="flex items-center gap-3 rounded-xl bg-blue-50 pl-4 pr-2 py-2">
            <div>
              <p className="text-xs text-gray-500">Limit for one customer</p>
              <p className="text-xl font-bold text-gray-900">{isLoading ? '—' : limit === null ? 'Not set' : rupees(limit)}</p>
            </div>
            {canSetLimit && (
              <Button variant="ghost" className="gap-2 text-blue-600" disabled={isLoading} onClick={() => setDraft(String(limit ?? ''))}>
                <Pencil size={16} /> {limit === null ? 'Set limit' : 'Change'}
              </Button>
            )}
          </div>
        ) : (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); saveLimit(); }}>
            <div>
              <label htmlFor="postpaid-limit" className="block text-xs font-medium text-gray-500 mb-1">Limit for one customer (₹)</label>
              <Input id="postpaid-limit" type="number" min={1} step={1} required autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} className="w-40" />
            </div>
            <Button type="submit" disabled={busy === 'limit'}>{busy === 'limit' ? 'Saving...' : 'Save limit'}</Button>
            <Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
          </form>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-3">{error}</div>}
        {success && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm px-4 py-3">{success}</div>}
        {rows.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Mobile</TableHead>
                <TableHead>Delivery Boy</TableHead>
                <TableHead className="text-right">Owes</TableHead>
                <TableHead>Deliveries</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.customerId}>
                  <TableCell><span className="font-medium text-gray-900 block">{r.name || 'Unnamed'}</span><span className="text-xs text-gray-500">{r.code}</span></TableCell>
                  <TableCell>{r.mobile}</TableCell>
                  <TableCell>{r.deliveryBoy || '—'}</TableCell>
                  <TableCell className={`text-right font-bold ${r.overLimit ? 'text-red-600' : 'text-gray-900'}`}>{rupees(r.due)}</TableCell>
                  <TableCell>
                    {r.state === 'running' && <Badge variant="success">Running</Badge>}
                    {r.state === 'stopped' && <Badge variant={r.overLimit ? 'destructive' : 'warning'}>{r.overLimit ? 'Stopped' : 'Stopped, now below limit'}</Badge>}
                    {r.state === 'none' && <Badge variant="outline">No running plan</Badge>}
                  </TableCell>
                  <TableCell className="text-right">
                    {canSwitch && r.state === 'running' && (
                      <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => change(r, 'stop')}>Stop deliveries</Button>
                    )}
                    {canSwitch && r.state === 'stopped' && (
                      <Button size="sm" disabled={!!busy} onClick={() => change(r, 'start')}>Start again</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : !isLoading && (
          <p className="text-sm text-gray-500">
            {limit === null ? 'Set a limit to see who has crossed it.' : `No postpaid customer owes ${rupees(limit)} or more.`}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
