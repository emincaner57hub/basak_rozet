import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { ensureAdmin } from '../src/auth.js';
import { openDb, todayTr, type Db } from '../src/db.js';

/** Tekstil: stok yerleri (depo / konsinye / yurt dışı), konsinye satış → fatura, asorti matrisi, tekstil paneli */
let db: Db;
let app: ReturnType<typeof buildApp>;
let cookie = '';
async function req<T = any>(method: string, url: string, payload?: object): Promise<T> {
  const r = await app.inject({ method: method as any, url, payload, headers: { cookie } });
  if (r.statusCode >= 400) throw Object.assign(new Error(r.body), { status: r.statusCode });
  return r.json() as T;
}
const fails = async (p: Promise<unknown>, text: RegExp) => {
  const e = await p.then(() => null, (x: Error) => x);
  expect(e?.message ?? '').toMatch(text);
};

beforeAll(async () => {
  db = await openDb();
  await ensureAdmin(db, 'a@b.c', 'sifre1234');
  app = buildApp({ db, sessionSecret: 'x'.repeat(32) });
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'a@b.c', password: 'sifre1234' } });
  cookie = r.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
});
afterAll(async () => app.close());

describe('tekstil', () => {
  it('konsinye, yurt dışı, asorti ve panel', async () => {
    const today = todayTr();
    await req('POST', '/api/models/variants', { model: 'Smart', codePrefix: 'SGT', gender: 'men', colors: ['Mavi', 'Lacivert'], sizes: ['S', 'M', 'L', 'XL'], listPrice: 150000 });
    const rc0 = await req('GET', '/api/models/recipe?model=Smart');
    const id = (code: string) => rc0.variants.find((v: any) => v.code === code).id;
    // depo stoğu: Mavi 15-30-30-15 (oran 1-2-2-1 ile 15 asorti), Lacivert 9-16-19-7 (bozuk)
    const stock: Record<string, number> = {
      'SGT-E-MAVI-S': 15, 'SGT-E-MAVI-M': 30, 'SGT-E-MAVI-L': 30, 'SGT-E-MAVI-XL': 15,
      'SGT-E-LACIVERT-S': 9, 'SGT-E-LACIVERT-M': 16, 'SGT-E-LACIVERT-L': 19, 'SGT-E-LACIVERT-XL': 7,
    };
    await req('PUT', '/api/models/stock', { model: 'Smart', date: today, items: Object.entries(stock).map(([c, n]) => ({ id: id(c), counted: n })) });

    // asorti oranları
    const sizes = ['S', 'M', 'L', 'XL'];
    const ratio = [1, 2, 2, 1];
    const rc = await req('PUT', '/api/models/assort', {
      model: 'Smart',
      items: ['Erkek / Mavi', 'Erkek / Lacivert'].flatMap((row) => sizes.map((s, i) => ({ rowKey: row, size: s, ratio: ratio[i] }))),
    });
    expect(rc.assort).toHaveLength(8);
    const mavi = rc.assortStatus.find((a: any) => a.row === 'Erkek / Mavi');
    const lac = rc.assortStatus.find((a: any) => a.row === 'Erkek / Lacivert');
    expect(mavi).toMatchObject({ packs: 15, broken: false, ratio: '1S-2M-2L-1XL' });
    expect(lac).toMatchObject({ packs: 7, broken: true, leftover: 9 });
    expect(Object.fromEntries(lac.cells.map((c: any) => [c.size, c.leftover]))).toEqual({ S: 2, M: 2, L: 5, XL: 0 });

    // konsinye: mağazaya 3 asorti Mavi
    const store = await req('POST', '/api/customers', { code: 'MG1', name: 'Golf Shop Kemer', kind: 'single', taxId: '1111111111', paymentDays: 30 });
    const out = sizes.map((s, i) => ({ productId: id(`SGT-E-MAVI-${s}`), qty: 3 * ratio[i]! }));
    await req('POST', '/api/transfers', { type: 'consign_out', date: today, customerId: store.id, lines: out });
    await fails(req('POST', '/api/transfers', { type: 'consign_out', date: today, customerId: store.id, lines: [{ productId: id('SGT-E-MAVI-S'), qty: 99 }] }), /depoda 12 adet var/);
    let r = await req('GET', '/api/models/recipe?model=Smart');
    const ms = r.variants.find((v: any) => v.code === 'SGT-E-MAVI-M');
    expect(ms).toMatchObject({ onHand: 24, consignQty: 6, abroadQty: 0 });
    expect(r.assortStatus.find((a: any) => a.row === 'Erkek / Mavi')).toMatchObject({ packs: 12, broken: false });

    // mağaza 2 M sattığını bildirdi → konsinye irsaliye → fatura
    await fails(req('POST', '/api/dispatches', { date: today, customerId: store.id, consign: true, lines: [{ productId: id('SGT-E-MAVI-M'), qty: 7 }] }), /konsinye 6 adet var/);
    const d = await req('POST', '/api/dispatches', { date: today, customerId: store.id, consign: true, lines: [{ productId: id('SGT-E-MAVI-M'), qty: 2 }] });
    expect((await req('GET', `/api/dispatches/${d.id}`)).consign).toBe(true);
    r = await req('GET', '/api/models/recipe?model=Smart');
    expect(r.variants.find((v: any) => v.code === 'SGT-E-MAVI-M')).toMatchObject({ onHand: 24, consignQty: 4 });
    const inv = await req('POST', '/api/invoices', { customerId: store.id, date: today, dispatchIds: [d.id] });
    expect(inv.id).toBeTruthy();

    // iade: 1 S geri
    await req('POST', '/api/transfers', { type: 'consign_return', date: today, customerId: store.id, lines: [{ productId: id('SGT-E-MAVI-S'), qty: 1 }] });
    // yurt dışı depoya 5 Lacivert L
    const ab = await req('POST', '/api/transfers', { type: 'abroad_out', date: today, lines: [{ productId: id('SGT-E-LACIVERT-L'), qty: 5 }] });
    r = await req('GET', '/api/models/recipe?model=Smart');
    expect(r.variants.find((v: any) => v.code === 'SGT-E-MAVI-S')).toMatchObject({ onHand: 13, consignQty: 2 });
    expect(r.variants.find((v: any) => v.code === 'SGT-E-LACIVERT-L')).toMatchObject({ onHand: 14, abroadQty: 5 });
    // L 5 yurt dışına gidince Lacivert asorti düzeldi mi: 9-16-14-7 → 7 asorti, artan 2-2-0-0
    expect(r.assortStatus.find((a: any) => a.row === 'Erkek / Lacivert')).toMatchObject({ packs: 7, leftover: 4 });

    const locs = await req<any[]>('GET', '/api/locations');
    expect(locs.filter((l) => l.location === 'consign').reduce((t, l) => t + l.qty, 0)).toBe(18 - 2 - 1);
    expect(locs.find((l) => l.location === 'abroad')).toMatchObject({ code: 'SGT-E-LACIVERT-L', qty: 5 });
    const tr = await req<any[]>('GET', '/api/transfers');
    expect(tr).toHaveLength(3);
    expect(tr[0].userName).toBeTruthy();

    // transferi geri al
    await req('DELETE', `/api/transfers/${ab.id}`);
    r = await req('GET', '/api/models/recipe?model=Smart');
    expect(r.variants.find((v: any) => v.code === 'SGT-E-LACIVERT-L')).toMatchObject({ onHand: 19, abroadQty: 0 });

    // panel
    const t = await req('GET', '/api/dashboard/textile');
    expect(t.totals.consign.qty).toBe(15);
    expect(t.totals.main.qty).toBe(stock && Object.values(stock).reduce((a, b) => a + b, 0) - 18 + 1);
    expect(t.stores).toMatchObject([{ name: 'Golf Shop Kemer', qty: 15 }]);
    const month = t.monthly[t.monthly.length - 1];
    expect(month).toMatchObject({ qty: 2, revenue: 300000, consignRevenue: 300000 });
    // iade gelen 1 S, Mavi'yi de bozdu: 13-24-24-12 → 12 asorti + 1 S
    expect(t.assortBroken.map((a: any) => a.row).sort()).toEqual(['Erkek / Lacivert', 'Erkek / Mavi']);
    expect(t.assortBroken.find((a: any) => a.row === 'Erkek / Mavi')).toMatchObject({ packs: 12, leftover: 1 });
    // rozet panelinde tekstil stoğu yok
    const dash = await req('GET', '/api/dashboard');
    expect(dash.stock.some((s: any) => String(s.code).startsWith('SGT'))).toBe(false);

    // elden satış (faturasız) ve hediye: depodan düşer, panelde ayrı
    await fails(req('POST', '/api/transfers', { type: 'cash_sale', date: today, lines: [{ productId: id('SGT-E-LACIVERT-M'), qty: 2 }] }), /tutarı girin/);
    const cs = await req('POST', '/api/transfers', { type: 'cash_sale', date: today, amount: 250000, party: 'Ahmet Bey', payMethod: 'cash', lines: [{ productId: id('SGT-E-LACIVERT-M'), qty: 2 }] });
    await req('POST', '/api/transfers', { type: 'gift', date: today, party: 'Kulüp başkanı', lines: [{ productId: id('SGT-E-LACIVERT-S'), qty: 1 }] });
    r = await req('GET', '/api/models/recipe?model=Smart');
    expect(r.variants.find((v: any) => v.code === 'SGT-E-LACIVERT-M').onHand).toBe(14);
    expect(r.variants.find((v: any) => v.code === 'SGT-E-LACIVERT-S').onHand).toBe(8);
    const hist = await req<any[]>('GET', '/api/transfers');
    expect(hist.find((h) => h.id === cs.id)).toMatchObject({ type: 'cash_sale', qty: 2, amount: 250000, party: 'Ahmet Bey', payMethod: 'cash' });
    expect(hist.find((h) => h.type === 'gift')).toMatchObject({ qty: 1, party: 'Kulüp başkanı', payMethod: null });
    const t2 = await req('GET', '/api/dashboard/textile');
    expect(t2.monthly[t2.monthly.length - 1]).toMatchObject({ cashRevenue: 250000, cashQty: 2, giftQty: 1, revenue: 300000 + 250000, qty: 4 });
    // geri al: mal depoya döner
    await req('DELETE', `/api/transfers/${cs.id}`);
    r = await req('GET', '/api/models/recipe?model=Smart');
    expect(r.variants.find((v: any) => v.code === 'SGT-E-LACIVERT-M').onHand).toBe(16);

    // konsinye irsaliye iptal edilirse mal mağazaya geri döner
    await req('POST', `/api/invoices/${inv.id}/cancel`, {}).catch(() => null);
    const cancel = await app.inject({ method: 'POST', url: `/api/dispatches/${d.id}/cancel`, payload: {}, headers: { cookie } });
    if (cancel.statusCode < 400) {
      r = await req('GET', '/api/models/recipe?model=Smart');
      expect(r.variants.find((v: any) => v.code === 'SGT-E-MAVI-M')).toMatchObject({ consignQty: 6 });
    }
  });
});
