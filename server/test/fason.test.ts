import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { ensureAdmin } from '../src/auth.js';
import { openDb, todayTr, type Db } from '../src/db.js';

/** Fason golf t-shirt: model + varyantlar, maliyet kartı (dövizli kumaş), fason parti → stok maliyeti, kâr */
let db: Db;
let app: ReturnType<typeof buildApp>;
let cookie = '';
async function req<T = any>(method: string, url: string, payload?: object): Promise<T> {
  const r = await app.inject({ method: method as any, url, payload, headers: { cookie } });
  if (r.statusCode >= 400) throw Object.assign(new Error(r.body), { status: r.statusCode });
  return r.json() as T;
}

beforeAll(async () => {
  db = await openDb();
  await ensureAdmin(db, 'a@b.c', 'sifre1234');
  app = buildApp({ db, sessionSecret: 'x'.repeat(32) });
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'a@b.c', password: 'sifre1234' } });
  cookie = r.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  // bugünün kurları (TCMB yerine)
  await db.query("INSERT INTO fx_rates(date, currency, unit, forex_buying, forex_selling) VALUES ($1,'USD',1,40,40.1),($1,'EUR',1,45,45.1)", [todayTr()]);
});
afterAll(async () => app.close());

describe('fason ürün', () => {
  it('model, varyant, maliyet kartı, fason parti, kâr', async () => {
    const v = await req('POST', '/api/models/variants', {
      model: 'Golf T-shirt', codePrefix: 'gt', colors: ['Beyaz', 'Lacivert'], sizes: ['S', 'M'], category: 'Tekstil', listPrice: 90000, exportPrice: 30, exportCurrency: 'USD',
      retailPrice: 1499.9,
    });
    expect(v.created).toEqual(['GT-BEYAZ-S', 'GT-BEYAZ-M', 'GT-LACIVERT-S', 'GT-LACIVERT-M']);
    expect((await req('POST', '/api/models/variants', { model: 'Golf T-shirt', codePrefix: 'GT', colors: ['Beyaz'], sizes: ['S', 'L'] })).skipped).toEqual(['GT-BEYAZ-S']);
    // cinsiyet koda ve varyant adına girer; aynı renk/beden kadın ve erkek için çakışmaz
    const ge = await req('POST', '/api/models/variants', { model: 'Golf T-shirt', codePrefix: 'GT', gender: 'men', colors: ['Beyaz'], sizes: ['S'] });
    const gk = await req('POST', '/api/models/variants', { model: 'Golf T-shirt', codePrefix: 'GT', gender: 'women', colors: ['Beyaz'], sizes: ['S'] });
    expect([ge.created, gk.created]).toEqual([['GT-E-BEYAZ-S'], ['GT-K-BEYAZ-S']]);
    const prods = await req<any[]>('GET', '/api/products');
    const ws = prods.find((p) => p.code === 'GT-BEYAZ-S');
    expect(ws).toMatchObject({ model: 'Golf T-shirt', variant: 'Beyaz / S', source: 'fason', sellable: false, exportPrice: 30, exportCurrency: 'USD', gender: null, retailPrice: 1499.9, retailCurrency: 'TRY' });
    expect(prods.find((p) => p.code === 'GT-K-BEYAZ-S')).toMatchObject({ gender: 'women', variant: 'Kadın / Beyaz / S', name: 'Golf T-shirt · Kadın / Beyaz / S' });
    expect(prods.find((p) => p.code === 'GT-BEYAZ-L')).toMatchObject({ gender: null, retailPrice: null, retailCurrency: null });

    // Maliyet kartı: kumaş 1,2 m × 5 USD = 240 ₺; logo 30; şerit 0,5 m × 10 = 5; işçilik 80; kargo 15; ihracat 1 USD = 40
    const rc = await req('PUT', '/api/models/recipe', {
      model: 'Golf T-shirt',
      items: [
        { stage: 'production', type: 'fabric', name: 'Kumaş', qty: 1.2, unit: 'metre', unitPrice: 5, currency: 'USD' },
        { stage: 'production', type: 'logo', name: 'Logo', qty: 1, unit: 'adet', unitPrice: 30, currency: 'TRY' },
        { stage: 'production', type: 'ribbon', name: 'Şerit', qty: 0.5, unit: 'metre', unitPrice: 10, currency: 'TRY' },
        { stage: 'production', type: 'labor', name: 'İşçilik', qty: 1, unit: 'adet', unitPrice: 80, currency: 'TRY' },
        { stage: 'delivery', type: 'cargo', name: 'Kargo', qty: 1, unit: 'adet', unitPrice: 15, currency: 'TRY' },
        { stage: 'export', type: 'export', name: 'İhracat', qty: 1, unit: 'adet', unitPrice: 1, currency: 'USD' },
      ],
    });
    expect(rc.totals.atWorkshop).toBe(35500); // 355 ₺
    expect(rc.totals.domestic).toBe(37000); // + kargo 15
    expect(rc.totals.abroad).toBe(41000); // + ihracat 40
    expect(rc.totals.abroadUsd).toBeCloseTo(10.25, 2);
    const vw = rc.variants.find((x: any) => x.code === 'GT-BEYAZ-S');
    expect(vw.domesticMargin).toBeCloseTo((900 - 370) / 900, 3);
    expect(vw.exportTry).toBe(120000);
    expect(vw.exportMargin).toBeCloseTo((1200 - 410) / 1200, 3);
    expect((await req<any[]>('GET', '/api/models')).find((m) => m.model === 'Golf T-shirt')).toMatchObject({ variants: 7, items: 6, domestic: 37000 });

    // Fason parti: 100 adet (60 + 40); gerçek faturalar: kumaş 600 USD (×40 = 24.000 ₺), logo 3.000, işçilik 8.500, kargo 1.500
    const workshop = await req('POST', '/api/suppliers', { name: 'Atölye Yıldız', kind: 'workshop' });
    const ids = Object.fromEntries(prods.map((p) => [p.code, p.id]));
    const lot = await req('POST', '/api/lots', {
      date: todayTr(), supplierId: workshop.id, kind: 'fason', currency: 'TRY', fxRate: 1, allocation: 'qty',
      lines: [{ productId: ids['GT-BEYAZ-S'], qty: 60, unitPriceFx: 0 }, { productId: ids['GT-LACIVERT-M'], qty: 40, unitPriceFx: 0 }],
      costs: [
        { type: 'fabric', description: 'Kumaş 120 m', amount: 2400000, currency: 'USD', amountFx: 600, fxRate: 40 },
        { type: 'logo', amount: 300000 },
        { type: 'labor', description: 'Kesim, dikim, düğme', amount: 850000 },
        { type: 'cargo', amount: 150000 },
      ],
    });
    const d = await req('GET', `/api/lots/${lot.id}`);
    expect(d.kind).toBe('fason');
    expect(d.costs[0]).toMatchObject({ type: 'fabric', currency: 'USD' });
    expect(Number(d.costs[0].amountFx)).toBe(600);
    expect(d.lines.map((l: any) => Math.round(l.unitCost))).toEqual([37000, 37000]); // 37.000 ₺ / 100 adet = 370 ₺
    await req('POST', `/api/lots/${lot.id}/receive`, { date: todayTr() });
    const after = (await req('GET', '/api/models/recipe?model=' + encodeURIComponent('Golf T-shirt'))).variants.find((x: any) => x.code === 'GT-BEYAZ-S');
    expect(after).toMatchObject({ onHand: 60 });
    expect(Number(after.avgCost)).toBeCloseTo(37000, 0);

    // Model adı değişir: varyantlar ve kart birlikte
    await req('POST', '/api/models/rename', { from: 'Golf T-shirt', to: 'Golf Polo' });
    expect((await req('GET', '/api/models/recipe?model=Golf%20Polo')).items).toHaveLength(6);
  });
  it('maliyet kartı parti toplamıyla girilebilir; masrafsız parti kartla değerlenir', async () => {
    await req('POST', '/api/models/variants', { model: 'Polo', codePrefix: 'PL', colors: ['Siyah'], sizes: ['M'], listPrice: 100000 });
    // 312 adet için: işçilik 312 × 500 ₺, şerit 178 m × 0,45 USD (×40) → adet başı 500 + 10,27 ₺
    const rc = await req('PUT', '/api/models/recipe', {
      model: 'Polo', batchQty: 312,
      items: [
        { stage: 'production', type: 'labor', name: 'İşçilik', qty: 312, unit: 'adet', unitPrice: 500, currency: 'TRY' },
        { stage: 'production', type: 'ribbon', name: 'Şerit', qty: 178, unit: 'metre', unitPrice: 0.45, currency: 'USD' },
      ],
    });
    expect(rc.batchQty).toBe(312);
    expect(rc.totals.atWorkshop).toBe(50000 + Math.round((178 * 0.45 * 40 * 100) / 312));
    expect((await req('GET', '/api/models/recipe?model=Polo')).batchQty).toBe(312);
    // stok masrafsız (0 maliyetle) girse de kâr kart maliyetiyle hesaplanır
    const pl = (await req<any[]>('GET', '/api/products')).find((p) => p.code === 'PL-SIYAH-M');
    await db.query('UPDATE products SET avg_cost = 0 WHERE id = $1', [pl.id]);
    const v = (await req('GET', '/api/models/recipe?model=Polo')).variants[0];
    expect(v.avgCost).toBeNull();
    expect(v.domesticMargin).toBeCloseTo((1000 - rc.totals.domestic / 100) / 1000, 3);
  });
  it('varyant fiyatları toplu kaydedilir; başka modelin ürünü reddedilir', async () => {
    const rc = await req('GET', '/api/models/recipe?model=Polo');
    const id = rc.variants[0].id;
    const r = await req('PUT', '/api/models/prices', {
      model: 'Polo', items: [{ id, listPrice: 150000, retailPrice: 79, retailCurrency: 'EUR', exportPrice: 27, exportCurrency: 'USD' }],
    });
    expect(r.variants[0]).toMatchObject({ listPrice: 150000, retailPrice: 79, retailCurrency: 'EUR', exportPrice: 27, exportCurrency: 'USD' });
    const other = (await req<any[]>('GET', '/api/products')).find((p) => p.model && p.model !== 'Polo');
    await expect(req('PUT', '/api/models/prices', { model: 'Polo', items: [{ id: other.id, listPrice: 1, retailPrice: null, retailCurrency: null, exportPrice: null, exportCurrency: null }] })).rejects.toThrow();
  });
  it('model tablosundan stok düzeltme: fark, kim ve geçmiş', async () => {
    const rc = await req('GET', '/api/models/recipe?model=Polo');
    const v = rc.variants[0];
    const r = await req('PUT', '/api/models/stock', { model: 'Polo', date: todayTr(), note: 'depo sayımı', items: [{ id: v.id, counted: v.onHand + 25 }] });
    expect(r.changed).toEqual([{ code: 'PL-SIYAH-M', from: v.onHand, to: v.onHand + 25 }]);
    expect(r.recipe.variants[0].onHand).toBe(v.onHand + 25);
    expect(r.recipe.variants[0].avgCost).toBeCloseTo(rc.totals.domestic, 0); // maliyet yoktu → kart maliyeti
    await req('PUT', '/api/models/stock', { model: 'Polo', date: todayTr(), items: [{ id: v.id, counted: 5 }] });
    const log = await req<any[]>('GET', '/api/models/stock-log?model=Polo');
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ code: 'PL-SIYAH-M', qty: 5 - (v.onHand + 25), note: `Stok düzeltme: ${v.onHand + 25} → 5` });
    expect(log[1].note).toBe(`Stok düzeltme: ${v.onHand} → ${v.onHand + 25} · depo sayımı`);
    expect(log[0].userName).toBeTruthy();
  });
});
