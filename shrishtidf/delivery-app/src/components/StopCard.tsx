import { useState } from 'react';
import { Check, MapPin, Minus, Pencil, Plus, X } from 'lucide-react';
import clsx from 'clsx';
import { customerAddress } from '../lib/format';
import { packetLabel, packetsPerPack, toPackets, type DeliveryItem, type Mark, type Stop } from '../lib/run';

const REASONS = [
  { label: "Customer didn't want milk", status: 'skipped' },
  { label: 'Door locked / no one home', status: 'skipped' },
  { label: 'Packet leaked or damaged', status: 'damaged' },
] as const;

const STATUS_LABEL: Record<string, string> = {
  delivered: 'Delivered',
  skipped: 'Not delivered',
  not_delivered: 'Not delivered',
  damaged: 'Damaged',
};

function mapUrl(c: Stop['customer']) {
  const place = c.latitude && c.longitude ? `${Number(c.latitude)},${Number(c.longitude)}` : customerAddress(c);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

function startPackets(item: DeliveryItem) {
  return toPackets(item, item.quantity_delivered) || toPackets(item, item.quantity_ordered);
}

type Props = { stop: Stop; number: number; onMark: (marks: Mark[]) => Promise<boolean> };

export default function StopCard({ stop, number, onMark }: Props) {
  const { customer, items } = stop;
  const done = items.every((i) => i.status !== 'pending');

  const [editing, setEditing] = useState(false);
  const [packets, setPackets] = useState<Record<string, number>>({});
  // The reason for a non-delivery must not follow it when it is corrected to delivered.
  const [note, setNote] = useState(items[0].status === 'delivered' ? items[0].remark ?? '' : '');
  const [showNote, setShowNote] = useState(false);
  const [showReasons, setShowReasons] = useState(false);
  const [saving, setSaving] = useState(false);

  const packetsOf = (item: DeliveryItem) => packets[item.subscription_id] ?? startPackets(item);
  const nothingToDeliver = items.every((i) => packetsOf(i) === 0);

  const save = async (marks: Mark[]) => {
    setSaving(true);
    const saved = await onMark(marks);
    setSaving(false);
    if (saved) {
      setEditing(false);
      setShowReasons(false);
      setShowNote(false);
    }
  };

  const markDelivered = () =>
    save(items.map((item) => {
      const quantity = packetsOf(item) / packetsPerPack(item);
      return { item, quantity, status: quantity > 0 ? 'delivered' : 'skipped', remark: note.trim() };
    }));

  const markNotDelivered = (reason: (typeof REASONS)[number]) =>
    save(items.map((item) => ({
      item,
      quantity: 0,
      status: reason.status,
      remark: [reason.label, showNote ? note.trim() : ''].filter(Boolean).join(' - '),
    })));

  return (
    <article className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
      <div className="flex items-start gap-3">
        <span className="shrink-0 w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center text-sm font-bold">{number}</span>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-bold text-slate-900 leading-tight">{customer.name || 'Customer'}</h2>
          <p className="text-[15px] text-slate-600 mt-1 leading-snug">{customerAddress(customer)}</p>
        </div>
        <a href={mapUrl(customer)} target="_blank" rel="noreferrer" aria-label="Open map"
          className="shrink-0 w-11 h-11 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center active:bg-blue-100">
          <MapPin className="w-5 h-5" />
        </a>
      </div>

      {done && !editing ? (
        <div className="mt-3 pt-3 border-t border-slate-100 flex items-end justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            {items.map((item) => (
              <div key={item.subscription_id}>
                <p className={clsx('font-bold', item.status === 'delivered' ? 'text-green-700' : 'text-red-700')}>
                  {STATUS_LABEL[item.status]}
                  {item.status === 'delivered' && `: ${packetLabel(item, item.quantity_delivered)}`}
                </p>
                <p className="text-sm text-slate-600">{item.products?.name}{item.remark && ` · ${item.remark}`}</p>
              </div>
            ))}
          </div>
          <button onClick={() => setEditing(true)}
            className="shrink-0 h-11 px-4 rounded-xl bg-slate-100 text-slate-700 font-semibold flex items-center gap-2 active:bg-slate-200">
            <Pencil className="w-4 h-4" /> Change
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 space-y-2">
            {items.map((item) => {
              const count = packetsOf(item);
              const ordered = toPackets(item, item.quantity_ordered);
              const change = (by: number) =>
                setPackets((p) => ({ ...p, [item.subscription_id]: Math.max(0, count + by) }));
              return (
                <div key={item.subscription_id} className="bg-slate-50 rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 leading-tight">{item.products?.name}</p>
                    <p className="text-sm text-slate-600 mt-0.5">{item.product_variants?.packet_size} packets</p>
                    {count !== ordered && <p className="text-sm font-semibold text-amber-700">Ordered {ordered}</p>}
                  </div>
                  <div className="shrink-0 flex items-center">
                    <button disabled={saving || count <= 0} onClick={() => change(-1)} aria-label="Less"
                      className="w-11 h-11 rounded-xl bg-white border border-slate-300 flex items-center justify-center active:bg-slate-100 disabled:opacity-40">
                      <Minus className="w-5 h-5" />
                    </button>
                    <span className="w-11 text-center text-2xl font-bold text-slate-900">{count}</span>
                    <button disabled={saving} onClick={() => change(1)} aria-label="More"
                      className="w-11 h-11 rounded-xl bg-white border border-slate-300 flex items-center justify-center active:bg-slate-100 disabled:opacity-40">
                      <Plus className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {showNote ? (
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} autoFocus
              aria-label="Note" placeholder="e.g. Left with watchman"
              className="mt-3 w-full h-12 px-4 rounded-xl border border-slate-300 text-base outline-none focus:border-blue-600" />
          ) : (
            <button onClick={() => setShowNote(true)} className="mt-1 h-10 text-sm font-semibold text-blue-700">
              + Add note
            </button>
          )}

          {showReasons ? (
            <div className="mt-2 space-y-2">
              <p className="font-semibold text-slate-900">Why not delivered?</p>
              {REASONS.map((reason) => (
                <button key={reason.label} disabled={saving} onClick={() => markNotDelivered(reason)}
                  className="w-full min-h-12 px-4 rounded-xl border border-red-200 bg-red-50 text-red-800 font-semibold text-left active:bg-red-100 disabled:opacity-60">
                  {reason.label}
                </button>
              ))}
              <button disabled={saving} onClick={() => setShowReasons(false)} className="w-full h-11 font-semibold text-slate-600">Back</button>
            </div>
          ) : (
            <div className="mt-2 flex gap-2">
              <button disabled={saving} onClick={() => setShowReasons(true)}
                className="h-14 px-3 rounded-xl border border-slate-300 text-slate-700 font-semibold flex items-center gap-1.5 active:bg-slate-100 disabled:opacity-60">
                <X className="w-5 h-5" /> Not delivered
              </button>
              <button disabled={saving || nothingToDeliver} onClick={markDelivered}
                className="flex-1 h-14 rounded-xl bg-green-700 text-white text-lg font-bold flex items-center justify-center gap-2 active:bg-green-800 disabled:opacity-50">
                <Check className="w-6 h-6" /> {saving ? 'Saving...' : 'Delivered'}
              </button>
            </div>
          )}
          {editing && !showReasons && (
            <button disabled={saving} onClick={() => { setEditing(false); setPackets({}); }} className="mt-1 w-full h-11 font-semibold text-slate-600">
              Cancel
            </button>
          )}
        </>
      )}
    </article>
  );
}
