import { useEffect, useMemo, useState } from 'react';
import { api, PAY_LABEL, TRANSFER_LABEL, type LocationRow, type ModelRecipe, type CashPayMethod as PayMethod, type TransferType } from '../api';
import { fmtNum, formatTL, today, trDate } from '../money';
import { Link, useNav } from '../router';
import { Badge, Confirm, Empty, ErrorLine, Field, IntInput, Modal, MoneyInput, Page, SearchSelect, Stat, useLoad, useToast } from '../ui';

/**
 * Konsinye ve yurt dışı depo (15.12.2026). Mağazaya bırakılan mal hâlâ bizim stoğumuzdur; mağaza sattıkça bildirir,
 * konsinye stoktan irsaliye kesilir ve faturalanır. Yurt dışı depodaki mal da bizimdir. Transferler maliyeti değiştirmez.
 */

/** Varyant adından tablo hücresi: "Erkek / Mavi / M" → satır "Erkek / Mavi", beden "M" */
export function cellOf(variant: string | null, name: string) {
  const parts = (variant ?? name).split(' / ').map((x) => x.trim());
  return parts.length > 1 ? { row: parts.slice(0, -1).join(' / '), size: parts[parts.length - 1]! } : { row: parts[0]!, size: '' };
}
/** Varyantları satır × beden tablosuna dizer (sıra varyant açılış sırası) */
export function gridOf<T extends { variant: string | null; name: string }>(items: T[]) {
  const rows: string[] = [];
  const sizes: string[] = [];
  const at = new Map<string, T>();
  for (const v of items) {
    const c = cellOf(v.variant, v.name);
    if (!rows.includes(c.row)) rows.push(c.row);
    if (!sizes.includes(c.size)) sizes.push(c.size);
    at.set(`${c.row}|${c.size}`, v);
  }
  return { rows, sizes, at: (r: string, s: string) => at.get(`${r}|${s}`) };
}

const TYPE_TITLE: Record<TransferType, string> = {
  consign_out: 'Konsinyeye mal ver',
  consign_return: 'Konsinyeden iade al',
  abroad_out: 'Yurt dışı depoya gönder',
  abroad_return: 'Yurt dışı depodan geri al',
  cash_sale: 'Elden satış (faturasız)',
  gift: 'Hediye',
};

/**
 * Transfer: model seçilir, renk × beden tablosuna adet girilir. Depodan çıkışta asorti tanımlıysa
 * her satıra "× paket" yazılarak oranla doldurulur (ör. 3 paket 1-2-2-1 → 3-6-6-3).
 */
export function TransferDialog({
  type,
  model: model0,
  customerId: cust0,
  onClose,
  onDone,
}: {
  type: TransferType;
  model?: string;
  customerId?: number | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const models = useLoad(() => api.models(), []);
  const customers = useLoad(() => api.customers(), []);
  const locs = useLoad(() => api.locations(), []);
  const [model, setModel] = useState(model0 ?? '');
  const [customerId, setCustomerId] = useState<number | null>(cust0 ?? null);
  const [rc, setRc] = useState<ModelRecipe | null>(null);
  const [qty, setQty] = useState<Record<number, number | null>>({});
  const [packs, setPacks] = useState<Record<string, number | null>>({});
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [party, setParty] = useState('');
  const [payMethod, setPayMethod] = useState<PayMethod>('cash');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const consign = type === 'consign_out' || type === 'consign_return';
  const fromMain = type === 'consign_out' || type === 'abroad_out' || type === 'cash_sale' || type === 'gift';
  const cash = type === 'cash_sale';
  useEffect(() => {
    setRc(null);
    setQty({});
    setPacks({});
    if (model) api.modelRecipe(model).then(setRc, (e) => setErr(e.message));
  }, [model]);
  const available = (v: ModelRecipe['variants'][number]) => {
    if (fromMain) return v.onHand;
    if (type === 'abroad_return') return v.abroadQty;
    return (locs.data ?? []).filter((l) => l.location === 'consign' && l.customerId === customerId && l.productId === v.id).reduce((t, l) => t + l.qty, 0);
  };
  const variants = (rc?.variants ?? []).filter((v) => v.active);
  const g = gridOf(variants);
  const ratioOf = (row: string, size: string) => rc?.assort.find((a) => a.rowKey === row && a.size === size)?.ratio ?? 0;
  const hasAssort = (row: string) => g.sizes.some((s) => ratioOf(row, s) > 0);
  const total = Object.values(qty).reduce<number>((t, n) => t + (n ?? 0), 0);
  const over = variants.filter((v) => (qty[v.id] ?? 0) > available(v));
  function fillPacks(row: string, n: number | null) {
    setPacks((p) => ({ ...p, [row]: n }));
    setQty((q) => {
      const next = { ...q };
      for (const s of g.sizes) {
        const v = g.at(row, s);
        if (v && ratioOf(row, s) > 0) next[v.id] = n ? n * ratioOf(row, s) : null;
      }
      return next;
    });
  }
  async function save() {
    setBusy(true);
    setErr('');
    try {
      const lines = variants.filter((v) => (qty[v.id] ?? 0) > 0).map((v) => ({ productId: v.id, qty: qty[v.id]! }));
      await api.createTransfer({
        type, date, customerId: consign ? customerId : null, note: note.trim() || null, lines,
        amount: cash ? amount : null, party: party.trim() || null, payMethod: cash ? payMethod : null,
      });
      toast(`${fmtNum(total)} adet · ${TRANSFER_LABEL[type].toLocaleLowerCase('tr')}`);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const stores = (customers.data ?? []).filter((c) => c.kind !== 'chain');
  return (
    <Modal
      title={TYPE_TITLE[type]}
      onClose={onClose}
      width={900}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-bad">{err}</span>}
          <span className="mr-auto text-sm text-muted">{total ? `Toplam ${fmtNum(total)} adet` : ''}</span>
          <button className="btn" onClick={onClose}>
            Vazgeç
          </button>
          <button className="btn btn-primary" disabled={!total || busy || over.length > 0 || (consign && !customerId) || (cash && amount == null)} onClick={save}>
            {TYPE_TITLE[type]}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-4 gap-3">
        {consign && (
          <Field label="Mağaza" className="col-span-2">
            <SearchSelect items={stores} value={customerId} onChange={setCustomerId} label={(c) => c.name} placeholder="Mağaza seçin" />
          </Field>
        )}
        <Field label="Model" className={consign ? '' : 'col-span-2'}>
          <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">Seçin</option>
            {models.data?.map((m) => (
              <option key={m.model}>{m.model}</option>
            ))}
          </select>
        </Field>
        <Field label="Tarih">
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {(type === 'cash_sale' || type === 'gift') && (
          <Field label={cash ? 'Alıcı (isteğe bağlı)' : 'Kime (isteğe bağlı)'}>
            <input className="input" value={party} onChange={(e) => setParty(e.target.value)} placeholder={cash ? 'ör. Ahmet Bey' : 'ör. kulüp, etkinlik'} />
          </Field>
        )}
        {cash && (
          <>
            <Field label="Alınan tutar (₺) *">
              <MoneyInput value={amount} onChange={setAmount} />
            </Field>
            <Field label="Ödeme">
              <select className="input" value={payMethod} onChange={(e) => setPayMethod(e.target.value as PayMethod)}>
                {(Object.keys(PAY_LABEL) as PayMethod[]).map((k) => (
                  <option key={k} value={k}>
                    {PAY_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <Field label="Açıklama (isteğe bağlı)" className={type === 'gift' ? 'col-span-3' : cash ? 'col-span-1' : 'col-span-4'}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={type === 'gift' ? 'ör. turnuva ödülü' : 'ör. sezon açılışı, irsaliye no'} />
        </Field>
      </div>
      {cash && rc && total > 0 && (
        <p className="mb-2 text-sm text-muted">
          Liste fiyatıyla (KDV hariç) {formatTL(variants.reduce((t, v) => t + (qty[v.id] ?? 0) * (v.listPrice ?? 0), 0))}. Elden satış belgesizdir; panelde satışlara ayrı kalem olarak eklenir.
        </p>
      )}
      {type === 'gift' && <p className="mb-2 text-sm text-muted">Hediye edilen malın maliyeti panelde gider olarak görünür.</p>}
      {consign && !fromMain && !customerId && <p className="text-sm text-muted">Önce mağazayı seçin.</p>}
      {rc && (consign && !fromMain ? !!customerId : true) && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl">
            <thead>
              <tr>
                <th>Renk</th>
                {fromMain && g.rows.some(hasAssort) && <th className="w-28 text-right">Asorti × paket</th>}
                {g.sizes.map((s) => (
                  <th key={s} className="w-24 text-right">
                    {s || 'Adet'}
                  </th>
                ))}
                <th className="w-20 text-right">Toplam</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r}>
                  <td className="font-medium">
                    {r}
                    {hasAssort(r) && <div className="text-xs font-normal text-muted">asorti {g.sizes.filter((s) => ratioOf(r, s) > 0).map((s) => `${ratioOf(r, s)}${s}`).join('-')}</div>}
                  </td>
                  {fromMain && g.rows.some(hasAssort) && (
                    <td>{hasAssort(r) ? <IntInput value={packs[r] ?? null} onChange={(n) => fillPacks(r, n)} ariaLabel={`${r} paket`} /> : <span className="text-muted">—</span>}</td>
                  )}
                  {g.sizes.map((s) => {
                    const v = g.at(r, s);
                    if (!v) return <td key={s} className="text-muted">—</td>;
                    const av = available(v);
                    const bad = (qty[v.id] ?? 0) > av;
                    return (
                      <td key={s}>
                        <IntInput value={qty[v.id] ?? null} onChange={(n) => setQty((q) => ({ ...q, [v.id]: n }))} ariaLabel={`${r} ${s}`} />
                        <div className={`mt-0.5 text-right text-[11px] ${bad ? 'font-semibold text-bad' : 'text-muted'}`}>{fromMain ? 'depoda' : 'var'} {fmtNum(av)}</div>
                      </td>
                    );
                  })}
                  <td className="tabular text-right font-semibold">{fmtNum(g.sizes.reduce((t, s) => t + (qty[g.at(r, s)?.id ?? -1] ?? 0), 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {over.length > 0 && <p className="mt-2 text-sm text-bad">{over.map((v) => v.code).join(', ')}: mevcut adetten fazla.</p>}
    </Modal>
  );
}

/** Mağaza sattığını bildirdi: konsinye stoktan irsaliye kesilir, ardından faturalanır */
function SaleDialog({ customerId, customerName, rows, onClose }: { customerId: number; customerName: string; rows: LocationRow[]; onClose: () => void }) {
  const { go } = useNav();
  const [qty, setQty] = useState<Record<number, number | null>>({});
  const [date, setDate] = useState(today());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const byModel = useMemo(() => {
    const m = new Map<string, LocationRow[]>();
    for (const r of rows) {
      const k = r.model ?? 'Diğer';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return [...m.entries()];
  }, [rows]);
  const total = Object.values(qty).reduce<number>((t, n) => t + (n ?? 0), 0);
  const over = rows.filter((r) => (qty[r.productId] ?? 0) > r.qty);
  async function save() {
    setBusy(true);
    setErr('');
    try {
      const lines = rows.filter((r) => (qty[r.productId] ?? 0) > 0).map((r) => ({ productId: r.productId, qty: qty[r.productId]! }));
      const d = await api.createDispatch({ date, customerId, orderId: null, carrier: null, trackingNo: null, note: 'Konsinye satış bildirimi', lines, consign: true });
      go(`/sevkiyat/${d.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`${customerName} · satış bildir`}
      onClose={onClose}
      width={900}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-bad">{err}</span>}
          <span className="mr-auto text-sm text-muted">{total ? `Satılan ${fmtNum(total)} adet` : ''}</span>
          <button className="btn" onClick={onClose}>
            Vazgeç
          </button>
          <button className="btn btn-primary" disabled={!total || busy || over.length > 0} onClick={save}>
            İrsaliye oluştur
          </button>
        </>
      }
    >
      <div className="mb-3 flex items-end gap-3">
        <Field label="Satış tarihi">
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <p className="flex-1 text-sm text-muted">Mağazanın bildirdiği satılan adetleri girin. Konsinye stoktan irsaliye kesilir; faturayı irsaliyeden ya da Faturalar'dan kesersiniz.</p>
      </div>
      {byModel.map(([m, rs]) => {
        const g = gridOf(rs.map((r) => ({ ...r, name: r.name })));
        return (
          <div key={m} className="mb-3">
            <div className="mb-1 text-sm font-semibold">{m}</div>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Renk</th>
                    {g.sizes.map((s) => (
                      <th key={s} className="w-24 text-right">
                        {s || 'Adet'}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r}>
                      <td className="font-medium">{r}</td>
                      {g.sizes.map((s) => {
                        const v = g.at(r, s);
                        if (!v) return <td key={s} className="text-muted">—</td>;
                        const bad = (qty[v.productId] ?? 0) > v.qty;
                        return (
                          <td key={s}>
                            <IntInput value={qty[v.productId] ?? null} onChange={(n) => setQty((q) => ({ ...q, [v.productId]: n }))} ariaLabel={`${r} ${s} satılan`} />
                            <div className={`mt-0.5 text-right text-[11px] ${bad ? 'font-semibold text-bad' : 'text-muted'}`}>mağazada {fmtNum(v.qty)}</div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </Modal>
  );
}

const cost = (r: LocationRow) => r.qty * (r.avgCost ?? 0);

export function ConsignPage() {
  const locs = useLoad(() => api.locations(), []);
  const transfers = useLoad(() => api.transfers(), []);
  const [dlg, setDlg] = useState<{ type: TransferType; customerId?: number | null } | null>(null);
  const [sale, setSale] = useState<{ id: number; name: string } | null>(null);
  const [undo, setUndo] = useState<number | null>(null);
  const reload = () => {
    locs.reload();
    transfers.reload();
  };
  const consign = (locs.data ?? []).filter((l) => l.location === 'consign');
  const abroad = (locs.data ?? []).filter((l) => l.location === 'abroad');
  const stores = useMemo(() => {
    const m = new Map<number, { id: number; name: string; rows: LocationRow[] }>();
    for (const r of consign) {
      if (!m.has(r.customerId!)) m.set(r.customerId!, { id: r.customerId!, name: r.customerName ?? '', rows: [] });
      m.get(r.customerId!)!.rows.push(r);
    }
    return [...m.values()];
  }, [locs.data]);
  const sum = (rs: LocationRow[], f: (r: LocationRow) => number) => rs.reduce((t, r) => t + f(r), 0);
  return (
    <Page
      title="Konsinye, yurt dışı ve elden"
      subtitle="Mağazalara konsinye bırakılan ve yurt dışı depodaki mal hâlâ sizin stoğunuzdur. Mağaza sattıkça 'Satış bildir' ile irsaliye ve fatura kesilir."
      actions={
        <>
          <button className="btn" onClick={() => setDlg({ type: 'gift' })}>
            Hediye
          </button>
          <button className="btn" onClick={() => setDlg({ type: 'cash_sale' })}>
            Elden satış
          </button>
          <button className="btn" onClick={() => setDlg({ type: 'abroad_out' })}>
            Yurt dışına gönder
          </button>
          <button className="btn btn-primary" onClick={() => setDlg({ type: 'consign_out' })}>
            + Mağazaya mal ver
          </button>
        </>
      }
    >
      <ErrorLine error={locs.error} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Konsinyede" value={`${fmtNum(sum(consign, (r) => r.qty))} adet`} sub={`${stores.length} mağaza`} />
        <Stat label="Konsinye değeri (maliyet)" value={formatTL(Math.round(sum(consign, cost)))} sub={`liste fiyatıyla ${formatTL(sum(consign, (r) => r.qty * (r.listPrice ?? 0)))}`} />
        <Stat label="Yurt dışı depoda" value={`${fmtNum(sum(abroad, (r) => r.qty))} adet`} />
        <Stat label="Yurt dışı değeri (maliyet)" value={formatTL(Math.round(sum(abroad, cost)))} />
      </div>
      <p className="mb-4 text-xs text-muted">Maliyet değeri: ürünün gerçek ortalama maliyeti; gerçek maliyet yoksa modelin maliyet kartı.</p>

      <h3 className="mb-2 text-sm font-semibold">Mağazalar</h3>
      {!stores.length && (
        <div className="card mb-4">
          <Empty>Konsinyede mal yok. "+ Mağazaya mal ver" ile başlayın.</Empty>
        </div>
      )}
      <div className="mb-6 grid gap-3 lg:grid-cols-2">
        {stores.map((s) => (
          <div key={s.id} className="card p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Link to={`/musteriler/${s.id}`} className="text-lg font-semibold">
                {s.name}
              </Link>
              <Badge tone="muted">{fmtNum(sum(s.rows, (r) => r.qty))} adet</Badge>
              <span className="text-sm text-muted">{formatTL(Math.round(sum(s.rows, cost)))}</span>
              <span className="flex-1" />
              <button className="btn btn-sm" onClick={() => setDlg({ type: 'consign_out', customerId: s.id })}>
                Mal ver
              </button>
              <button className="btn btn-sm" onClick={() => setDlg({ type: 'consign_return', customerId: s.id })}>
                İade al
              </button>
              <button className="btn btn-sm btn-primary" onClick={() => setSale({ id: s.id, name: s.name })}>
                Satış bildir
              </button>
            </div>
            <table className="tbl">
              <tbody>
                {s.rows.map((r) => (
                  <tr key={r.productId}>
                    <td>
                      <span className="font-medium">{r.model ? `${r.model} · ${r.variant ?? ''}` : r.name}</span> <span className="text-xs text-muted">{r.code}</span>
                    </td>
                    <td className="tabular w-16 text-right">{fmtNum(r.qty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">Yurt dışı depo</h3>
        <span className="flex-1" />
        {abroad.length > 0 && (
          <button className="btn btn-sm" onClick={() => setDlg({ type: 'abroad_return' })}>
            Depoya geri al
          </button>
        )}
      </div>
      <div className="card mb-6 overflow-x-auto">
        <table className="tbl">
          <tbody>
            {abroad.map((r) => (
              <tr key={r.productId}>
                <td>
                  <span className="font-medium">{r.model ? `${r.model} · ${r.variant ?? ''}` : r.name}</span> <span className="text-xs text-muted">{r.code}</span>
                </td>
                <td className="tabular w-20 text-right">{fmtNum(r.qty)}</td>
                <td className="tabular w-32 text-right text-muted">{formatTL(Math.round(cost(r)))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!abroad.length && <Empty>Yurt dışı depoda mal yok.</Empty>}
      </div>

      <h3 className="mb-2 text-sm font-semibold">Hareket geçmişi</h3>
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-28">Tarih</th>
              <th>İşlem</th>
              <th>Mağaza / kişi</th>
              <th className="w-20 text-right">Adet</th>
              <th className="w-32 text-right">Tutar</th>
              <th>Açıklama</th>
              <th className="w-32">Kim</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {transfers.data?.map((t) => (
              <tr key={t.id}>
                <td>{trDate(t.date)}</td>
                <td>{TRANSFER_LABEL[t.type]}</td>
                <td>{t.customerName ?? t.party ?? '—'}</td>
                <td className="tabular text-right">{fmtNum(t.qty)}</td>
                <td className="tabular text-right">
                  {t.type === 'cash_sale' ? (
                    <>
                      {formatTL(t.amount)}
                      <div className="text-xs text-muted">{t.payMethod ? PAY_LABEL[t.payMethod] : ''}</div>
                    </>
                  ) : t.type === 'gift' ? (
                    <span className="text-muted" title="Hediye edilen malın maliyeti">
                      maliyet {formatTL(t.cost)}
                    </span>
                  ) : (
                    ''
                  )}
                </td>
                <td className="text-sm text-muted">{t.note ?? ''}</td>
                <td className="text-sm">{t.userName ?? '—'}</td>
                <td className="w-20 text-right">
                  <button className="btn btn-sm" onClick={() => setUndo(t.id)}>
                    Geri al
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {transfers.data && !transfers.data.length && <Empty>Henüz hareket yok.</Empty>}
        <p className="p-3 text-xs text-muted">Konsinye satışlar irsaliye olarak İrsaliyeler'de görünür ("Konsinye satış bildirimi").</p>
      </div>

      {dlg && (
        <TransferDialog
          type={dlg.type}
          customerId={dlg.customerId}
          onClose={() => setDlg(null)}
          onDone={() => {
            setDlg(null);
            reload();
          }}
        />
      )}
      {sale && <SaleDialog customerId={sale.id} customerName={sale.name} rows={consign.filter((r) => r.customerId === sale.id)} onClose={() => setSale(null)} />}
      {undo != null && (
        <Confirm
          title="Hareketi geri al"
          text="Bu transfer silinir, mal eski yerine döner. Mal sonradan satıldıysa geri alınamaz."
          danger
          onClose={() => setUndo(null)}
          onYes={async () => {
            await api.deleteTransfer(undo);
            setUndo(null);
            reload();
          }}
        />
      )}
    </Page>
  );
}

/**
 * Asorti set seçici (irsaliye için): model seçilir, her renge kaç set gideceği yazılır;
 * adetler asorti oranıyla çarpılıp satır olarak eklenir (ör. 2 set 1-2-2-1 → S 2, M 4, L 4, XL 2).
 */
export function AssortPicker({ onClose, onAdd }: { onClose: () => void; onAdd: (lines: { productId: number; qty: number }[]) => void }) {
  const models = useLoad(() => api.models(), []);
  const [model, setModel] = useState('');
  const [rc, setRc] = useState<ModelRecipe | null>(null);
  const [sets, setSets] = useState<Record<string, number | null>>({});
  const [all, setAll] = useState<number | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setRc(null);
    setSets({});
    setAll(null);
    if (model) api.modelRecipe(model).then(setRc, (e) => setErr(e.message));
  }, [model]);
  const variants = (rc?.variants ?? []).filter((v) => v.active);
  const g = gridOf(variants);
  const ratioOf = (row: string, size: string) => rc?.assort.find((a) => a.rowKey === row && a.size === size)?.ratio ?? 0;
  const rows = g.rows.filter((r) => g.sizes.some((s) => ratioOf(r, s) > 0));
  const need = (r: string, s: string) => (sets[r] ?? 0) * ratioOf(r, s);
  const lines = rows.flatMap((r) => g.sizes.map((s) => ({ v: g.at(r, s), qty: need(r, s) }))).filter((x) => x.v && x.qty > 0).map((x) => ({ productId: x.v!.id, qty: x.qty }));
  const total = lines.reduce((t, l) => t + l.qty, 0);
  const totalSets = rows.reduce((t, r) => t + (sets[r] ?? 0), 0);
  const short = lines.filter((l) => l.qty > (variants.find((v) => v.id === l.productId)?.onHand ?? 0)).length;
  const withAssort = (models.data ?? []).filter((m) => m.items > 0);
  return (
    <Modal
      title="Asorti set ekle"
      onClose={onClose}
      width={860}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-bad">{err}</span>}
          <span className="mr-auto text-sm text-muted">{total ? `${fmtNum(totalSets)} set · ${fmtNum(total)} adet` : ''}</span>
          <button className="btn" onClick={onClose}>
            Vazgeç
          </button>
          <button className="btn btn-primary" disabled={!total} onClick={() => onAdd(lines)}>
            İrsaliyeye ekle
          </button>
        </>
      }
    >
      <div className="mb-3 flex items-end gap-3">
        <Field label="Model" className="w-72">
          <select className="input" value={model} onChange={(e) => setModel(e.target.value)} autoFocus>
            <option value="">Seçin</option>
            {withAssort.map((m) => (
              <option key={m.model}>{m.model}</option>
            ))}
          </select>
        </Field>
        {rows.length > 1 && (
          <Field label="Tüm renklere" className="w-40">
            <div className="flex gap-1">
              <IntInput value={all} onChange={setAll} ariaLabel="Tüm renklere set" />
              <button className="btn" disabled={!all} onClick={() => setSets(Object.fromEntries(rows.map((r) => [r, all])))}>
                ↓
              </button>
            </div>
          </Field>
        )}
      </div>
      {rc && !rows.length && (
        <p className="text-sm text-muted">
          Bu modelde asorti tanımlı değil. Model sayfasının altındaki <b>Asorti matrisi</b> bölümünden oranları girin.
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl">
            <thead>
              <tr>
                <th>Renk</th>
                <th className="w-28 text-right">Set</th>
                {g.sizes.map((s) => (
                  <th key={s} className="w-20 text-right">
                    {s || 'Adet'}
                  </th>
                ))}
                <th className="w-24 text-right">Depoda</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = rc!.assortStatus.find((a) => a.row === r);
                return (
                  <tr key={r}>
                    <td className="font-medium">
                      {r}
                      <div className="text-xs font-normal text-muted">asorti {g.sizes.filter((s) => ratioOf(r, s) > 0).map((s) => `${ratioOf(r, s)}${s}`).join('-')}</div>
                    </td>
                    <td>
                      <IntInput value={sets[r] ?? null} onChange={(n) => setSets((x) => ({ ...x, [r]: n }))} ariaLabel={`${r} set`} />
                    </td>
                    {g.sizes.map((s) => {
                      const v = g.at(r, s);
                      const n = need(r, s);
                      const bad = v && n > v.onHand;
                      return (
                        <td key={s} className={`tabular text-right ${bad ? 'font-semibold text-bad' : n ? '' : 'text-muted'}`} title={v ? `depoda ${v.onHand}` : undefined}>
                          {n ? fmtNum(n) : '—'}
                        </td>
                      );
                    })}
                    <td className="tabular text-right text-sm text-muted">{st ? `${fmtNum(st.packs)} set` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {short > 0 && <p className="mt-2 text-sm text-bad">Kırmızı bedenlerde depoda yeterli stok yok.</p>}
    </Modal>
  );
}
