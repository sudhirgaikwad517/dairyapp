import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { LogOut, RefreshCw, Search } from 'lucide-react';
import clsx from 'clsx';
import StopCard from '../components/StopCard';
import { api } from '../lib/api';
import { customerAddress } from '../lib/format';
import { groupByCustomer, type DeliveryItem, type Mark } from '../lib/run';

type Tab = 'pending' | 'done';

export default function DashboardScreen() {
  const [items, setItems] = useState<DeliveryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>('pending');
  const [search, setSearch] = useState('');
  const navigate = useNavigate();

  const user = JSON.parse(localStorage.getItem('delivery_user') || '{}');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/delivery-boy/run');
      setItems(res.data.data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Also when the phone is unlocked, so yesterday's list never stays on screen.
  useEffect(() => {
    void load();
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), message.error ? 6000 : 2500);
    return () => clearTimeout(timer);
  }, [message]);

  const handleMark = async (marks: Mark[]) => {
    const saved = new Map<string, Partial<DeliveryItem>>();
    try {
      for (const { item, status, quantity, remark } of marks) {
        const res = await api.patch(`/delivery-boy/run/${item.id}/mark`, { status, quantityDelivered: quantity, remark });
        const { id, status: newStatus, quantity_delivered, remark: newRemark } = res.data.data;
        saved.set(item.subscription_id, { id, status: newStatus, quantity_delivered, remark: newRemark });
      }
      const delivered = marks.some((m) => m.status === 'delivered');
      setMessage({ text: `${marks[0].item.customers.name}: ${delivered ? 'Delivered' : 'Not delivered'} - saved`, error: false });
      return true;
    } catch (error) {
      const reply = axios.isAxiosError(error) ? error.response?.data?.message : null;
      setMessage({ text: reply || 'Not saved. Check your internet and try again.', error: true });
      if (reply) void load(); // the list on screen is out of date
      return false;
    } finally {
      setItems((all) => all.map((i) => ({ ...i, ...saved.get(i.subscription_id) })));
    }
  };

  const handleLogout = () => {
    if (!window.confirm('Log out?')) return;
    api.post('/delivery-boy/logout').catch(() => {}).finally(() => {
      localStorage.removeItem('delivery_token');
      localStorage.removeItem('delivery_user');
      navigate('/login');
    });
  };

  const { numbers, pending, done } = useMemo(() => ({
    // Numbered over the whole round, so a stop keeps its number as others are marked.
    numbers: new Map(groupByCustomer(items).map((s, i) => [s.customerId, i + 1])),
    pending: groupByCustomer(items.filter((i) => i.status === 'pending')),
    done: groupByCustomer(items.filter((i) => i.status !== 'pending')),
  }), [items]);

  const words = search.trim().toLowerCase();
  const visible = (tab === 'pending' ? pending : done).filter((s) =>
    !words || `${s.customer.name} ${s.customer.phone} ${customerAddress(s.customer)}`.toLowerCase().includes(words));

  const refresh = () => { setLoading(true); void load(); };

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
        <div className="max-w-xl mx-auto px-4 pt-3 pb-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-slate-900 truncate">{user?.name || 'My deliveries'}</h1>
              <p className="text-sm text-slate-600">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            </div>
            <div className="flex gap-1 shrink-0">
              <button onClick={refresh} aria-label="Refresh" className="w-11 h-11 rounded-full flex items-center justify-center text-slate-700 active:bg-slate-100">
                <RefreshCw className={clsx('w-5 h-5', loading && 'animate-spin')} />
              </button>
              <button onClick={handleLogout} aria-label="Log out" className="w-11 h-11 rounded-full flex items-center justify-center text-slate-700 active:bg-slate-100">
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 mt-3">
            {([['pending', 'To deliver', pending.length], ['done', 'Done', done.length]] as const).map(([key, label, count]) => (
              <button key={key} onClick={() => setTab(key)} aria-pressed={tab === key}
                className={clsx('h-12 rounded-xl font-bold', tab === key ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700')}>
                {label} ({count})
              </button>
            ))}
          </div>

          <label className="relative block mt-2">
            <Search className="w-5 h-5 text-slate-500 absolute left-3 top-3" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
              aria-label="Search" placeholder="Search name, address or phone"
              className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-300 bg-white text-base outline-none focus:border-blue-600" />
          </label>
        </div>
      </header>

      <main className="max-w-xl mx-auto p-3 pb-24 space-y-3">
        {failed && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center">
            <p className="font-semibold text-red-800">Could not load the list. Check your internet.</p>
            <button onClick={refresh} className="mt-3 h-11 px-6 rounded-xl bg-red-700 text-white font-bold">Try again</button>
          </div>
        )}
        {visible.map((stop) => (
          <StopCard key={`${tab}-${stop.customerId}`} stop={stop} number={numbers.get(stop.customerId) ?? 0} onMark={handleMark} />
        ))}
        {visible.length === 0 && !failed && (
          <p className="text-center text-lg text-slate-600 py-16">
            {loading ? 'Loading...'
              : words ? 'No customer found'
              : items.length === 0 ? 'No deliveries today'
              : tab === 'pending' ? 'All deliveries are done!'
              : 'Nothing marked yet'}
          </p>
        )}
      </main>

      {message && (
        <div role="status" className={clsx('fixed bottom-4 inset-x-4 max-w-xl mx-auto rounded-xl px-4 py-3.5 text-white font-semibold text-center shadow-lg z-20',
          message.error ? 'bg-red-700' : 'bg-slate-900')}>
          {message.text}
        </div>
      )}
    </div>
  );
}
