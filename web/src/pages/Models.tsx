import { useEffect, useMemo, useState } from 'react';
import { api, COST_LABEL, GENDER_CODE, GENDER_LABEL, type Gender, RECIPE_TYPES, SOURCE_LABEL, STAGE_LABEL, type CostItem, type CostStage, type CostType, type ModelRecipe } from '../api';
import { decText, fmtNum, fmtPct, formatTL, formatUnit, moneyText, parseDec, parseMoney, today, trDate } from '../money';
import { Link, useNav } from '../router';
import { gridOf, TransferDialog } from './Consign';
import { Badge, Empty, ErrorLine, Field, IntInput, Modal, MoneyInput, Page, SearchSelect, Stat, useLoad, useToast } from '../ui';

/**
 * Modeller ve maliyet (12.12.2026): ürün ailesi (ör. Golf T-shirt), renk × beden varyantları, bir adedin maliyet kartı
 * (kumaş, logo, şerit, işçilik … → kargo → ihracat) ve varyant başına kâr. Gerçek maliyet fason partiden gelir.
 */
export function ModelsPage() {
  const { data, error, reload } = useLoad(() => api.models(), []);
  const [add, setAdd] = useState(false);
  const { go } = useNav();
  return (
    <Page
      title="Modeller ve maliyet"
      subtitle="Ürün aileleri (ör. Golf T-shirt), renk / beden varyantları ve bir adedin maliyet kartı. Gerçek maliyet fason üretim partisinden stoğa girer."
      actions={
        <button className="btn btn-primary" onClick={() => setAdd(true)}>
          + Yeni model
        </button>
      }
    >
      <ErrorLine error={error} />
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Model</th>
              <th>Kaynak</th>
              <th className="text-right">Varyant</th>
              <th className="text-right">Stok</th>
              <th className="text-right" title="Maliyet kartından: üretim + kargo">Türkiye maliyeti / adet</th>
              <th className="text-right" title="+ ihracat, nakliye, depo">Yurt dışı teslim / adet</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((m) => (
              <tr key={m.model} className="clickable" onClick={() => go(`/modeller/${encodeURIComponent(m.model)}`)}>
                <td className="font-medium">
                  {m.model}
                  {(m.category || m.gender) && (
                    <div className="text-xs font-normal text-muted">{[m.gender ? GENDER_LABEL[m.gender] : null, m.category].filter(Boolean).join(' · ')}</div>
                  )}
                </td>
                <td className="text-sm">{m.source ? SOURCE_LABEL[m.source] : '—'}</td>
                <td className="tabular text-right">{m.variants}</td>
                <td className="tabular text-right">{fmtNum(m.onHand)}</td>
                <td className="tabular text-right">{m.items ? formatUnit(m.domestic) : <span className="text-warn">kart yok</span>}</td>
                <td className="tabular text-right">
                  {m.items ? formatUnit(m.abroad) : '—'}
                  {m.abroadUsd != null && m.items > 0 && <div className="text-xs text-muted">≈ {fmtNum(m.abroadUsd, 2)} USD</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.length && <Empty>Henüz model yok. "+ Yeni model" ile başlayın (ör. Golf T-shirt).</Empty>}
      </div>
      {add && (
        <VariantsDialog
          onClose={() => setAdd(false)}
          onDone={(model) => {
            setAdd(false);
            reload();
            go(`/modeller/${encodeURIComponent(model)}`);
          }}
        />
      )}
    </Page>
  );
}

let k = 1;
type Row = CostItem & { key: number; priceText: string; qtyText: string };
const toRow = (i: CostItem): Row => ({ ...i, key: k++, priceText: decText(i.unitPrice), qtyText: decText(i.qty) });

export function ModelPage({ model }: { model: string }) {
  const toast = useToast();
  const { go } = useNav();
  const suppliers = useLoad(() => api.suppliers(), []);
  const [rc, setRc] = useState<ModelRecipe | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [err, setErr] = useState('');
  const [dirty, setDirty] = useState(false);
  const [addVar, setAddVar] = useState(false);
  const [rename, setRename] = useState(false);
  const [batchText, setBatchText] = useState('1');
  const [editPrices, setEditPrices] = useState(false);
  const [editStock, setEditStock] = useState(false);
  const [logKey, setLogKey] = useState(0);
  const [transfer, setTransfer] = useState<'consign_out' | 'abroad_out' | null>(null);
  const load = async () => {
    const r = await api.modelRecipe(model);
    setRc(r);
    setBatchText(String(r.batchQty ?? 1));
    if (r.items.length) setRows(r.items.map(toRow));
    else setRows((await api.modelTemplate()).map((t) => toRow({ ...t, unitPrice: 0, currency: 'TRY', supplierId: null })));
    setDirty(!r.items.length);
  };
  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, [model]);

  const fx = rc?.fx ?? {};
  const batch = Math.max(1, Math.round(parseDec(batchText) ?? 1));
  // canlı hesap (kaydetmeden); adet başı = kalem toplamı ÷ parti adedi
  const live = useMemo(() => {
    const per = rows.map((r) => {
      const rate = fx[r.currency]?.rate ?? null;
      const q = parseDec(r.qtyText) ?? 0;
      const p = parseDec(r.priceText) ?? 0;
      return { key: r.key, stage: r.stage, try: rate == null ? null : (q * p * rate * 100) / batch };
    });
    const st = (s: CostStage) => per.filter((x) => x.stage === s).reduce((t, x) => t + (x.try ?? 0), 0);
    const production = st('production');
    const delivery = st('delivery');
    const exp = st('export');
    return { per: new Map(per.map((x) => [x.key, x.try])), production, domestic: production + delivery, abroad: production + delivery + exp, exp };
  }, [rows, fx, batch]);
  const usd = fx.USD?.rate;
  const eur = fx.EUR?.rate;
  const set = (key: number, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setDirty(true);
  };

  async function save() {
    setErr('');
    try {
      const items: CostItem[] = rows
        .filter((r) => r.name.trim())
        .map((r) => ({ stage: r.stage, type: r.type, name: r.name, qty: parseDec(r.qtyText) ?? 0, unit: r.unit || 'adet', unitPrice: parseDec(r.priceText) ?? 0, currency: r.currency, supplierId: r.supplierId }));
      const r = await api.saveRecipe(model, items, batch);
      setRc(r);
      setRows(r.items.map(toRow));
      setDirty(false);
      toast('Maliyet kartı kaydedildi');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const stages: CostStage[] = ['production', 'delivery', 'export'];
  return (
    <Page
      back={<Link to="/modeller">‹ Modeller ve maliyet</Link>}
      title={
        <span className="flex items-center gap-2">
          {model}
          <button className="text-sm font-normal text-brand" onClick={() => setRename(true)}>
            adını değiştir
          </button>
        </span>
      }
      subtitle="Bir adedin maliyet kartı. Döviz kalemleri bugünkü TCMB kuruyla TL'ye çevrilir. Gerçekleşen maliyet fason üretim partisinden stoğa girer."
      actions={
        <>
          <button className="btn" onClick={() => setAddVar(true)}>
            + Varyant (renk × beden)
          </button>
          <button className="btn btn-primary" disabled={!rc?.variants.length} onClick={() => go(`/alimlar/yeni?model=${encodeURIComponent(model)}`)} title="Atölyeye verilen üretim partisi">
            + Fason üretim partisi
          </button>
        </>
      }
    >
      <ErrorLine error={err} />
      {rc && rc.missingFx.length > 0 && (
        <div className="mb-3 rounded-lg border border-warn bg-warn-soft px-3 py-2 text-sm">
          {rc.missingFx.join(', ')} kuru yok: Ayarlar → Para birimleri ve kurlar'dan TCMB kurlarını alın ya da para birimini açın.
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Atölye çıkışı / adet" value={formatUnit(live.production)} sub="kumaş, logo, şerit, işçilik…" />
        <Stat label="Türkiye depoda / adet" value={formatUnit(live.domestic)} sub={usd ? `≈ ${fmtNum(live.domestic / 100 / usd, 2)} USD` : 'kargo dahil'} />
        <Stat label="Yurt dışı teslim / adet" value={formatUnit(live.abroad)} sub={usd ? `≈ ${fmtNum(live.abroad / 100 / usd, 2)} USD · ${eur ? fmtNum(live.abroad / 100 / eur, 2) + ' EUR' : ''}` : 'ihracat, nakliye, depo dahil'} />
        <Stat label="Kurlar (TCMB alış)" value={<span className="text-base">{usd ? `USD ${fmtNum(usd, 4)}` : 'USD —'}</span>} sub={eur ? `EUR ${fmtNum(eur, 4)} · ${fx.USD?.date ?? ''}` : undefined} />
      </div>

      <div className="card mb-3 flex flex-wrap items-center gap-3 p-3 text-sm">
        <span className="font-medium">Bu kart kaç adet için?</span>
        <input
          className="input tabular w-24 text-right"
          inputMode="numeric"
          value={batchText}
          onChange={(e) => {
            setBatchText(e.target.value.replace(/[^0-9]/g, ''));
            setDirty(true);
          }}
          onBlur={() => setBatchText(String(batch))}
          aria-label="Parti adedi"
        />
        <span className="text-muted">
          {batch === 1
            ? 'Miktarları bir adet için girin (ör. 1,2 m kumaş). Partinin toplamını girecekseniz buraya parti adedini yazın.'
            : `Miktarlar ${fmtNum(batch)} adetlik partinin toplamı; adet başı maliyet = toplam ÷ ${fmtNum(batch)}.`}
        </span>
      </div>
      <div className="card mb-4 overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-48">Kalem</th>
              <th>Açıklama</th>
              <th className="w-24 text-right">{batch === 1 ? 'Miktar / adet' : `Miktar (${fmtNum(batch)} adet)`}</th>
              <th className="w-24">Birim</th>
              <th className="w-28 text-right">Birim fiyat</th>
              <th className="w-24">Para</th>
              <th className="w-44">Tedarikçi</th>
              <th className="w-28 text-right">₺ / adet</th>
              <th />
            </tr>
          </thead>
          {stages.map((s) => {
            const rs = rows.filter((r) => r.stage === s);
            const sub = s === 'production' ? live.production : s === 'delivery' ? live.domestic - live.production : live.exp;
            return (
              <tbody key={s}>
                <tr className="bg-paper/70">
                  <td colSpan={7} className="text-xs font-semibold uppercase tracking-wide text-muted">
                    {STAGE_LABEL[s]}
                  </td>
                  <td className="tabular text-right text-sm font-semibold">{formatUnit(sub)}</td>
                  <td />
                </tr>
                {rs.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <select
                        className="input"
                        value={r.type}
                        onChange={(e) => {
                          const t = e.target.value as CostType;
                          set(r.key, { type: t, stage: RECIPE_TYPES.find((x) => x.type === t)?.stage ?? r.stage });
                        }}
                      >
                        {RECIPE_TYPES.map((t) => (
                          <option key={t.type} value={t.type}>
                            {COST_LABEL[t.type]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input className="input" value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} />
                    </td>
                    <td>
                      <input className="input tabular text-right" inputMode="decimal" value={r.qtyText} onChange={(e) => set(r.key, { qtyText: e.target.value })} />
                    </td>
                    <td>
                      <input className="input" value={r.unit} onChange={(e) => set(r.key, { unit: e.target.value })} />
                    </td>
                    <td>
                      <input
                        className={`input tabular text-right ${r.priceText && parseDec(r.priceText) == null ? 'border-bad' : ''}`}
                        inputMode="decimal"
                        value={r.priceText}
                        placeholder="0"
                        onChange={(e) => set(r.key, { priceText: e.target.value })}
                      />
                    </td>
                    <td>
                      <select className="input" value={r.currency} onChange={(e) => set(r.key, { currency: e.target.value })}>
                        {['TRY', 'USD', 'EUR', 'GBP', 'CNY'].map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <SearchSelect items={suppliers.data ?? []} value={r.supplierId} onChange={(id) => set(r.key, { supplierId: id })} label={(x) => x.name} placeholder="—" />
                    </td>
                    <td className="tabular text-right">{live.per.get(r.key) == null ? <span className="text-warn">kur yok</span> : formatUnit(live.per.get(r.key))}</td>
                    <td className="w-8 text-right">
                      <button
                        className="px-1 text-lg text-bad"
                        aria-label="Kalemi sil"
                        onClick={() => {
                          setRows((x) => x.filter((y) => y.key !== r.key));
                          setDirty(true);
                        }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
        <div className="flex flex-wrap items-center gap-2 p-3">
          {RECIPE_TYPES.map((t) => (
            <button
              key={t.type}
              className="btn btn-sm"
              onClick={() => {
                setRows((x) => [...x, toRow({ stage: t.stage, type: t.type, name: COST_LABEL[t.type], qty: 1, unit: 'adet', unitPrice: 0, currency: 'TRY', supplierId: null })]);
                setDirty(true);
              }}
            >
              + {COST_LABEL[t.type]}
            </button>
          ))}
          <span className="flex-1" />
          <button className="btn btn-primary" disabled={!dirty} onClick={save}>
            {dirty ? 'Maliyet kartını kaydet' : 'Kaydedildi'}
          </button>
        </div>
      </div>

      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">Varyantlar ve kâr</h3>
        <span className="flex-1" />
        {!editPrices && !editStock && !!rc?.variants.length && (
          <>
            <button className="btn btn-sm" onClick={() => setTransfer('abroad_out')}>
              Yurt dışına gönder
            </button>
            <button className="btn btn-sm" onClick={() => setTransfer('consign_out')}>
              Mağazaya ver (konsinye)
            </button>
            <button className="btn btn-sm" onClick={() => setEditStock(true)}>
              Stoğu düzenle
            </button>
            <button className="btn btn-sm" onClick={() => setEditPrices(true)}>
              Fiyatları düzenle
            </button>
          </>
        )}
      </div>
      {editStock && rc && (
        <StockEditor
          model={model}
          variants={rc.variants}
          onCancel={() => setEditStock(false)}
          onSaved={(r, n) => {
            setRc(r);
            setEditStock(false);
            setLogKey((x) => x + 1);
            toast(n ? `${n} varyantın stoğu güncellendi` : 'Değişiklik yok');
          }}
        />
      )}
      {editPrices && rc && (
        <PriceEditor
          model={model}
          variants={rc.variants}
          onCancel={() => setEditPrices(false)}
          onSaved={(r) => {
            setRc(r);
            setEditPrices(false);
            toast('Fiyatlar kaydedildi');
          }}
        />
      )}
      <div className={`card overflow-x-auto ${editPrices || editStock ? 'hidden' : ''}`}>
        <table className="tbl">
          <thead>
            <tr>
              <th>Varyant</th>
              <th className="text-right" title="Ana depo">Depo</th>
              <th className="text-right" title="Mağazalarda konsinye">Konsinye</th>
              <th className="text-right" title="Yurt dışı depo">Yurt dışı</th>
              <th className="text-right" title="Fason partilerinden gelen gerçek ortalama maliyet">Gerçek maliyet</th>
              <th className="text-right" title="KDV hariç, toptan">Yurt içi fiyat</th>
              <th className="text-right" title="Tavsiye edilen perakende satış fiyatı, KDV dahil">Tavsiye perakende</th>
              <th className="text-right" title="Gerçek maliyet (yoksa kart) ile">Yurt içi kâr</th>
              <th className="text-right">İhracat fiyatı</th>
              <th className="text-right" title="Gerçek / kart maliyet + ihracat aşaması ile">İhracat kârı</th>
            </tr>
          </thead>
          <tbody>
            {rc?.variants.map((v) => (
              <tr key={v.id} className="clickable" onClick={() => go(`/urunler/${v.id}`)}>
                <td>
                  <span className="font-medium">{v.variant ?? v.name}</span> <span className="text-xs text-muted">{v.code}</span>
                  {!v.active && <Badge tone="muted">pasif</Badge>}
                </td>
                <td className="tabular text-right">{fmtNum(v.onHand)}</td>
                <td className="tabular text-right">{v.consignQty ? fmtNum(v.consignQty) : <span className="text-muted">—</span>}</td>
                <td className="tabular text-right">{v.abroadQty ? fmtNum(v.abroadQty) : <span className="text-muted">—</span>}</td>
                <td className="tabular text-right" title={v.avgCost == null ? 'Gerçek fatura girilmedi; maliyet kartı kullanılıyor' : undefined}>
                  {v.avgCost != null ? formatUnit(v.avgCost) : <span className="text-muted">kart: {formatUnit(live.domestic)}</span>}
                </td>
                <td className="tabular text-right">{formatTL(v.listPrice)}</td>
                <td className="tabular text-right">{v.retailPrice != null ? `${fmtNum(v.retailPrice, 2)} ${v.retailCurrency === 'TRY' ? '₺' : v.retailCurrency}` : '—'}</td>
                <td className={`tabular text-right ${v.domesticMargin != null && v.domesticMargin < 0 ? 'text-bad' : ''}`}>{fmtPct(v.domesticMargin)}</td>
                <td className="tabular text-right">
                  {v.exportPrice != null ? `${fmtNum(v.exportPrice, 2)} ${v.exportCurrency}` : '—'}
                  {v.exportTry != null && <div className="text-xs text-muted">≈ {formatTL(v.exportTry)}</div>}
                </td>
                <td className={`tabular text-right ${v.exportMargin != null && v.exportMargin < 0 ? 'text-bad' : ''}`}>{fmtPct(v.exportMargin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rc && !rc.variants.length && <Empty>Bu modelin varyantı yok. "+ Varyant (renk × beden)" ile ekleyin.</Empty>}
      </div>
      <p className="mt-2 text-xs text-muted">
        Kâr, kaydedilmiş maliyet kartı ve varyantın gerçek (stok ortalaması) maliyetiyle hesaplanır.
      </p>
      {rc && rc.variants.length > 0 && (
        <AssortMatrix
          rc={rc}
          onSaved={(r) => {
            setRc(r);
            toast('Asorti kaydedildi');
          }}
        />
      )}
      <StockLog key={logKey} model={model} />
      {transfer && (
        <TransferDialog
          type={transfer}
          model={model}
          onClose={() => setTransfer(null)}
          onDone={() => {
            setTransfer(null);
            load();
          }}
        />
      )}

      {addVar && (
        <VariantsDialog
          model={model}
          onClose={() => setAddVar(false)}
          onDone={() => {
            setAddVar(false);
            load();
          }}
        />
      )}
      {rename && <RenameDialog from={model} onClose={() => setRename(false)} onDone={(to) => go(`/modeller/${encodeURIComponent(to)}`)} />}
    </Page>
  );
}

/**
 * Asorti matrisi: her satır (cinsiyet / renk) için beden oranı, ör. 1S-2M-2L-1XL. Yanında ana depo stoğu:
 * tam asorti sayısı ve oranı bozan artanlar (kırmızı). Bozulan asortiler Tekstil panelinde uyarı olur.
 */
function AssortMatrix({ rc, onSaved }: { rc: ModelRecipe; onSaved: (r: ModelRecipe) => void }) {
  const variants = rc.variants.filter((v) => v.active);
  const g = gridOf(variants);
  const init = () => Object.fromEntries(rc.assort.map((a) => [`${a.rowKey}|${a.size}`, a.ratio]));
  const [ratio, setRatio] = useState<Record<string, number | null>>(init);
  const [all, setAll] = useState<Record<string, number | null>>({});
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    setRatio(init());
    setDirty(false);
  }, [rc.model, JSON.stringify(rc.assort)]);
  const st = (row: string) => rc.assortStatus.find((a) => a.row === row);
  const set = (k: string, v: number | null) => {
    setRatio((x) => ({ ...x, [k]: v }));
    setDirty(true);
  };
  async function save() {
    setErr('');
    try {
      const items = g.rows.flatMap((r) => g.sizes.map((s) => ({ rowKey: r, size: s, ratio: ratio[`${r}|${s}`] ?? 0 }))).filter((x) => x.ratio > 0);
      onSaved(await api.saveAssort(rc.model, items));
      setDirty(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <div className="mt-6">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">Asorti matrisi</h3>
        <span className="text-xs text-muted">Mağazaya verirken kullandığınız beden oranı (ör. 1S-2M-2L-1XL). Depo stoğu bu orana göre kaç tam asorti ediyor, gösterir.</span>
      </div>
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th rowSpan={2}>Renk</th>
              <th colSpan={g.sizes.length} className="text-center">
                Asorti oranı
              </th>
              <th colSpan={g.sizes.length} className="border-l border-line text-center">
                Depo stoğu
              </th>
              <th rowSpan={2} className="w-24 text-right">
                Tam asorti
              </th>
              <th rowSpan={2} className="w-28">
                Durum
              </th>
            </tr>
            <tr>
              {g.sizes.map((s) => (
                <th key={`r${s}`} className="w-20 text-right">
                  {s || 'Adet'}
                </th>
              ))}
              {g.sizes.map((s, i) => (
                <th key={`s${s}`} className={`w-16 text-right ${i === 0 ? 'border-l border-line' : ''}`}>
                  {s || 'Adet'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="bg-brand/5">
              <td>
                <div className="font-semibold">Tümü</div>
                <button
                  className="btn btn-sm mt-1"
                  disabled={!g.sizes.some((s) => all[s])}
                  onClick={() => {
                    setRatio((x) => {
                      const n = { ...x };
                      for (const r of g.rows) for (const s of g.sizes) if (all[s] != null && g.at(r, s)) n[`${r}|${s}`] = all[s]!;
                      return n;
                    });
                    setDirty(true);
                  }}
                >
                  ↓ Tümüne uygula
                </button>
              </td>
              {g.sizes.map((s) => (
                <td key={s}>
                  <IntInput value={all[s] ?? null} onChange={(v) => setAll((x) => ({ ...x, [s]: v }))} ariaLabel={`Tümü ${s} oranı`} />
                </td>
              ))}
              <td colSpan={g.sizes.length + 2} className="border-l border-line text-sm text-muted">
                Üst satıra oranı yazıp tüm renklere uygulayın; farklı olan rengi ayrıca değiştirin.
              </td>
            </tr>
            {g.rows.map((r) => {
              const s0 = st(r);
              return (
                <tr key={r}>
                  <td className="font-medium">{r}</td>
                  {g.sizes.map((s) => (
                    <td key={s}>{g.at(r, s) ? <IntInput value={ratio[`${r}|${s}`] ?? null} onChange={(v) => set(`${r}|${s}`, v)} ariaLabel={`${r} ${s} oranı`} /> : <span className="text-muted">—</span>}</td>
                  ))}
                  {g.sizes.map((s, i) => {
                    const v = g.at(r, s);
                    const c = s0?.cells.find((x) => x.size === s);
                    const left = c && c.leftover > 0;
                    return (
                      <td key={s} className={`tabular text-right ${i === 0 ? 'border-l border-line' : ''} ${left ? 'font-semibold text-bad' : ''}`} title={left ? `${c!.leftover} adet asorti dışında kalıyor` : undefined}>
                        {v ? fmtNum(v.onHand) : '—'}
                      </td>
                    );
                  })}
                  <td className="tabular text-right font-semibold">{s0 ? fmtNum(s0.packs) : '—'}</td>
                  <td className="text-sm">
                    {!s0 ? (
                      <span className="text-muted">oran yok</span>
                    ) : s0.broken ? (
                      <span className="text-bad">
                        bozuk · {s0.cells.filter((c) => c.leftover > 0).map((c) => `${c.size} +${c.leftover}`).join(', ')}
                      </span>
                    ) : (
                      <span className="text-ok">tam</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex items-center gap-2 p-3">
          <span className="text-xs text-muted">Durum kaydedilmiş orana göre hesaplanır. Kırmızı stok, tam asortiye girmeyen artan adettir.</span>
          <span className="flex-1" />
          {err && <span className="text-sm text-bad">{err}</span>}
          <button className="btn btn-primary" disabled={!dirty} onClick={save}>
            {dirty ? 'Asortiyi kaydet' : 'Kaydedildi'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Stoğu tablo üzerinde düzeltme: yeni miktar yazılır, fark kim / ne zaman bilgisiyle kayda geçer */
function StockEditor({ model, variants, onCancel, onSaved }: { model: string; variants: ModelRecipe['variants']; onCancel: () => void; onSaved: (r: ModelRecipe, changed: number) => void }) {
  const [counts, setCounts] = useState<Record<number, number | null>>(() => Object.fromEntries(variants.map((v) => [v.id, v.onHand])));
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const diffs = variants.map((v) => ({ v, to: counts[v.id], d: counts[v.id] == null ? 0 : counts[v.id]! - v.onHand }));
  const nChanged = diffs.filter((x) => x.d !== 0).length;
  async function save() {
    setBusy(true);
    setErr('');
    try {
      const items = diffs.filter((x) => x.d !== 0 && x.to != null).map((x) => ({ id: x.v.id, counted: x.to! }));
      const r = await api.saveModelStock(model, date, items, note.trim() || null);
      onSaved(r.recipe, r.changed.length);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card overflow-x-auto">
      <div className="flex flex-wrap items-end gap-3 p-3">
        <Field label="Tarih">
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Açıklama (isteğe bağlı)" className="min-w-[16rem] flex-1">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="ör. depo sayımı, ilk stok girişi" />
        </Field>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th>Varyant</th>
            <th className="w-24 text-right">Şu an</th>
            <th className="w-32 text-right">Yeni miktar</th>
            <th className="w-24 text-right">Fark</th>
          </tr>
        </thead>
        <tbody>
          {diffs.map(({ v, d }) => (
            <tr key={v.id} className={d ? 'bg-brand/5' : ''}>
              <td>
                <span className="font-medium">{v.variant ?? v.name}</span> <span className="text-xs text-muted">{v.code}</span>
              </td>
              <td className="tabular text-right text-muted">{fmtNum(v.onHand)}</td>
              <td>
                <IntInput value={counts[v.id] ?? null} onChange={(x) => setCounts((c) => ({ ...c, [v.id]: x != null && x < 0 ? 0 : x }))} ariaLabel={`${v.code} yeni miktar`} />
              </td>
              <td className={`tabular text-right font-semibold ${d > 0 ? 'text-ok' : d < 0 ? 'text-bad' : 'text-muted'}`}>{d > 0 ? `+${fmtNum(d)}` : d ? fmtNum(d) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-2 p-3">
        <span className="text-xs text-muted">Yeni miktarı yazın; fark, tarih ve sizin adınızla stok geçmişine kaydedilir. Satış ve partiler buradan değil, kendi belgelerinden girer.</span>
        <span className="flex-1" />
        {err && <span className="text-sm text-bad">{err}</span>}
        <button className="btn" onClick={onCancel}>
          Vazgeç
        </button>
        <button className="btn btn-primary" disabled={!nChanged || busy} onClick={save}>
          {nChanged ? `${nChanged} değişikliği kaydet` : 'Değişiklik yok'}
        </button>
      </div>
    </div>
  );
}

/** Modelin elle yapılan stok değişiklikleri: ne zaman, kim, hangi varyant, eski → yeni */
function StockLog({ model }: { model: string }) {
  const { data } = useLoad(() => api.modelStockLog(model), [model]);
  const [open, setOpen] = useState(false);
  if (!data?.length) return null;
  const shown = open ? data : data.slice(0, 5);
  return (
    <div className="mt-6">
      <h3 className="mb-2 text-sm font-semibold">Stok değişiklik geçmişi</h3>
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-40">Kayıt zamanı</th>
              <th className="w-28">Tarih</th>
              <th>Varyant</th>
              <th className="w-20 text-right">Fark</th>
              <th>Açıklama</th>
              <th className="w-36">Kim</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="text-sm text-muted">{new Date(r.createdAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td className="text-sm">{trDate(r.date)}</td>
                <td>
                  <span className="font-medium">{r.variant ?? r.code}</span> <span className="text-xs text-muted">{r.code}</span>
                </td>
                <td className={`tabular text-right font-semibold ${r.qty > 0 ? 'text-ok' : 'text-bad'}`}>{r.qty > 0 ? `+${fmtNum(r.qty)}` : fmtNum(r.qty)}</td>
                <td className="text-sm">{r.note ?? '—'}</td>
                <td className="text-sm">{r.userName ?? <span className="text-muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.length > 5 && (
          <div className="p-2 text-center">
            <button className="text-sm text-brand" onClick={() => setOpen(!open)}>
              {open ? 'Daha az göster' : `Tümünü göster (${data.length})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

type PriceRow = { list: string; retail: string; retailCur: string; exp: string; expCur: string };
const decMoney = (t: string) => {
  const k = parseMoney(t);
  return k == null ? null : k / 100;
};
const CURS_RETAIL = ['TRY', 'USD', 'EUR', 'GBP'];
const CURS_EXPORT = ['USD', 'EUR', 'GBP'];

/** Varyant fiyatlarını tablo üzerinde düzenleme: üst satır tümüne uygular, her satır ayrıca değişebilir */
function PriceEditor({ model, variants, onCancel, onSaved }: { model: string; variants: ModelRecipe['variants']; onCancel: () => void; onSaved: (r: ModelRecipe) => void }) {
  const [rows, setRows] = useState<Record<number, PriceRow>>(() =>
    Object.fromEntries(
      variants.map((v) => [
        v.id,
        {
          list: moneyText(v.listPrice),
          retail: v.retailPrice == null ? '' : moneyText(Math.round(v.retailPrice * 100)),
          retailCur: v.retailCurrency ?? 'TRY',
          exp: v.exportPrice == null ? '' : moneyText(Math.round(v.exportPrice * 100)),
          expCur: v.exportCurrency ?? 'USD',
        },
      ]),
    ),
  );
  const [all, setAll] = useState<PriceRow>({ list: '', retail: '', retailCur: 'TRY', exp: '', expCur: 'USD' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const bad = (t: string) => t.trim() !== '' && parseMoney(t) == null;
  const invalid = Object.values(rows).some((r) => bad(r.list) || bad(r.retail) || bad(r.exp));
  const setRow = (id: number, patch: Partial<PriceRow>) => setRows((x) => ({ ...x, [id]: { ...x[id]!, ...patch } }));
  function applyAll() {
    setRows((x) =>
      Object.fromEntries(
        Object.entries(x).map(([id, r]) => [
          id,
          {
            ...r,
            ...(all.list.trim() ? { list: all.list } : {}),
            ...(all.retail.trim() ? { retail: all.retail, retailCur: all.retailCur } : {}),
            ...(all.exp.trim() ? { exp: all.exp, expCur: all.expCur } : {}),
          },
        ]),
      ),
    );
  }
  async function save() {
    setBusy(true);
    setErr('');
    try {
      const items = variants.map((v) => {
        const r = rows[v.id]!;
        const retail = decMoney(r.retail);
        const exp = decMoney(r.exp);
        return { id: v.id, listPrice: parseMoney(r.list), retailPrice: retail, retailCurrency: retail == null ? null : r.retailCur, exportPrice: exp, exportCurrency: exp == null ? null : r.expCur };
      });
      onSaved(await api.saveModelPrices(model, items));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const cell = (value: string, onChange: (v: string) => void, label: string, cur?: { value: string; options: string[]; onChange: (v: string) => void }) => (
    <div className="flex gap-1">
      <input className={`input tabular min-w-[6rem] text-right ${bad(value) ? 'border-bad' : ''}`} inputMode="decimal" value={value} placeholder="—" aria-label={label} onChange={(e) => onChange(e.target.value)} />
      {cur && (
        <select className="input w-20 shrink-0" value={cur.value} onChange={(e) => cur.onChange(e.target.value)} aria-label={`${label} para birimi`}>
          {cur.options.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      )}
    </div>
  );
  return (
    <div className="card overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th>Varyant</th>
            <th className="w-40 text-right">Yurt içi (toptan, KDV hariç ₺)</th>
            <th className="w-56 text-right">Tavsiye perakende (KDV dahil)</th>
            <th className="w-56 text-right">İhracat fiyatı</th>
          </tr>
        </thead>
        <tbody>
          <tr className="bg-brand/5">
            <td>
              <div className="font-semibold">Tümü</div>
              <button className="btn btn-sm mt-1" onClick={applyAll} disabled={!all.list.trim() && !all.retail.trim() && !all.exp.trim()}>
                ↓ Tümüne uygula
              </button>
            </td>
            <td>{cell(all.list, (v) => setAll({ ...all, list: v }), 'Tümü yurt içi')}</td>
            <td>{cell(all.retail, (v) => setAll({ ...all, retail: v }), 'Tümü perakende', { value: all.retailCur, options: CURS_RETAIL, onChange: (c) => setAll({ ...all, retailCur: c }) })}</td>
            <td>{cell(all.exp, (v) => setAll({ ...all, exp: v }), 'Tümü ihracat', { value: all.expCur, options: CURS_EXPORT, onChange: (c) => setAll({ ...all, expCur: c }) })}</td>
          </tr>
          {variants.map((v) => {
            const r = rows[v.id]!;
            return (
              <tr key={v.id}>
                <td>
                  <span className="font-medium">{v.variant ?? v.name}</span> <span className="text-xs text-muted">{v.code}</span>
                </td>
                <td>{cell(r.list, (x) => setRow(v.id, { list: x }), `${v.code} yurt içi`)}</td>
                <td>{cell(r.retail, (x) => setRow(v.id, { retail: x }), `${v.code} perakende`, { value: r.retailCur, options: CURS_RETAIL, onChange: (c) => setRow(v.id, { retailCur: c }) })}</td>
                <td>{cell(r.exp, (x) => setRow(v.id, { exp: x }), `${v.code} ihracat`, { value: r.expCur, options: CURS_EXPORT, onChange: (c) => setRow(v.id, { expCur: c }) })}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex items-center gap-2 p-3">
        <span className="text-xs text-muted">Üst satıra yazıp "Tümüne uygula" deyin; farklı olan satırları ayrıca değiştirin. Boş bırakılan fiyat silinir.</span>
        <span className="flex-1" />
        {err && <span className="text-sm text-bad">{err}</span>}
        <button className="btn" onClick={onCancel}>
          Vazgeç
        </button>
        <button className="btn btn-primary" disabled={invalid || busy} onClick={save}>
          Fiyatları kaydet
        </button>
      </div>
    </div>
  );
}

function RenameDialog({ from, onClose, onDone }: { from: string; onClose: () => void; onDone: (to: string) => void }) {
  const [to, setTo] = useState(from);
  const [err, setErr] = useState('');
  return (
    <Modal
      title="Model adını değiştir"
      onClose={onClose}
      width={420}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-bad">{err}</span>}
          <button className="btn" onClick={onClose}>
            Vazgeç
          </button>
          <button
            className="btn btn-primary"
            disabled={!to.trim() || to.trim() === from}
            onClick={async () => {
              try {
                await api.renameModel(from, to.trim());
                onDone(to.trim());
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            Değiştir
          </button>
        </>
      }
    >
      <Field label="Yeni ad">
        <input className="input" value={to} onChange={(e) => setTo(e.target.value)} autoFocus />
      </Field>
      <p className="mt-2 text-sm text-muted">Varyantlar ve maliyet kartı birlikte taşınır.</p>
    </Modal>
  );
}

/** Renk × beden varyantlarını toplu açar (yeni model ya da var olana ekleme) */
function VariantsDialog({ model, onClose, onDone }: { model?: string; onClose: () => void; onDone: (model: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState(model ?? '');
  const [prefix, setPrefix] = useState('');
  const [colors, setColors] = useState('');
  const [sizes, setSizes] = useState('S, M, L, XL, XXL');
  const [category, setCategory] = useState('Tekstil');
  const [listPrice, setListPrice] = useState<number | null>(null);
  const [exp, setExp] = useState('');
  const [expCur, setExpCur] = useState('USD');
  const [gender, setGender] = useState<Gender | ''>('');
  const [retail, setRetail] = useState('');
  const [retailCur, setRetailCur] = useState('TRY');
  const [err, setErr] = useState('');
  const split = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  const auto = (name.trim().split(/\s+/).map((w) => w[0]).join('') || 'M').toLocaleUpperCase('tr').replace(/[^A-Z0-9]/g, '');
  const n = Math.max(1, split(colors).length) * Math.max(1, split(sizes).length);
  return (
    <Modal
      title={model ? `${model} · varyant ekle` : 'Yeni model'}
      onClose={onClose}
      width={560}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-bad">{err}</span>}
          <button className="btn" onClick={onClose}>
            Vazgeç
          </button>
          <button
            className="btn btn-primary"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                const r = await api.createVariants({
                  model: name.trim(), codePrefix: prefix.trim() || auto, colors: split(colors), sizes: split(sizes), category: category || null,
                  listPrice, exportPrice: parseDec(exp), exportCurrency: expCur, source: 'fason',
                  gender: gender || null, retailPrice: parseDec(retail), retailCurrency: retailCur,
                });
                toast(`${r.created.length} varyant açıldı${r.skipped.length ? ` · ${r.skipped.length} zaten vardı` : ''}`);
                onDone(name.trim());
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            {n} varyant aç
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Model adı">
          <input className="input" value={name} disabled={!!model} onChange={(e) => setName(e.target.value)} placeholder="Golf T-shirt" autoFocus={!model} />
        </Field>
        <Field label="Kod öneki">
          <input className="input font-mono" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder={auto} />
        </Field>
        <Field label="Renkler (virgülle)" className="col-span-2">
          <input className="input" value={colors} onChange={(e) => setColors(e.target.value)} placeholder="Beyaz, Lacivert, Siyah" autoFocus={!!model} />
        </Field>
        <Field label="Bedenler (virgülle)" className="col-span-2">
          <input className="input" value={sizes} onChange={(e) => setSizes(e.target.value)} />
        </Field>
        <Field label="Cinsiyet">
          <select className="input" value={gender} onChange={(e) => setGender(e.target.value as Gender | '')}>
            <option value="">—</option>
            {(Object.keys(GENDER_LABEL) as Gender[]).map((g) => (
              <option key={g} value={g}>
                {GENDER_LABEL[g]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kategori">
          <input className="input" value={category} onChange={(e) => setCategory(e.target.value)} />
        </Field>
        <Field label="Yurt içi fiyat (toptan, KDV hariç)">
          <MoneyInput value={listPrice} onChange={setListPrice} />
        </Field>
        <Field label="Tavsiye perakende (KDV dahil)">
          <div className="flex gap-1">
            <input className="input tabular text-right" inputMode="decimal" value={retail} onChange={(e) => setRetail(e.target.value)} placeholder="ör. 1499,90" />
            <select className="input w-20" value={retailCur} onChange={(e) => setRetailCur(e.target.value)}>
              {['TRY', 'USD', 'EUR', 'GBP'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="İhracat fiyatı">
          <div className="flex gap-1">
            <input className="input tabular text-right" inputMode="decimal" value={exp} onChange={(e) => setExp(e.target.value)} placeholder="ör. 24,50" />
            <select className="input w-20" value={expCur} onChange={(e) => setExpCur(e.target.value)}>
              {['USD', 'EUR', 'GBP'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </Field>
      </div>
      <p className="mt-3 text-sm text-muted">
        Kodlar: <span className="font-mono">{[(prefix.trim() || auto).toUpperCase(), gender ? GENDER_CODE[gender] : '', 'RENK', 'BEDEN'].filter(Boolean).join('-')}</span>
        {gender ? ` (${GENDER_CODE[gender]} = ${GENDER_LABEL[gender]})` : ''}. Varyantlar "Fason üretim" kaynaklı açılır ve hazır olana kadar müşteri
        portalında görünmez (Ürünler'den "Satılabilir" işaretlenir). Var olan kodlar atlanır.
      </p>
    </Modal>
  );
}
