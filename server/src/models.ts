import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Queryable } from './db.js';
import { todayTr } from './db.js';
import { rateOn } from './fx.js';
import { daySchema, fail, optText, type Row } from './lib.js';
import { recalc } from './costing.js';
import { stockByLocation } from './consign.js';

/**
 * Modeller (ürün aileleri) ve maliyet kartı (12.12.2026: fason golf t-shirt).
 * - Model: "Golf T-shirt"; varyantlar renk × beden ayrı stok kalemi (GT-BEYAZ-M).
 * - Maliyet kartı bir adedin kalemleri; aşamalar: üretim (kumaş, logo, şerit, işçilik, ambalaj) → teslim (kargo)
 *   → ihracat (ihracat masrafı, yurt dışı nakliye, depo). Her kalem kendi para biriminde; TL karşılığı TCMB kuruyla.
 * - Gerçek maliyet fason partiden (Alımlar → Fason üretim) gelir: gerçek faturalar adetlere dağıtılıp stoğa girer.
 */
export const STAGES = ['production', 'delivery', 'export'] as const;
export const STAGE_OF: Record<string, (typeof STAGES)[number]> = {
  fabric: 'production', logo: 'production', ribbon: 'production', labor: 'production', packaging: 'production', other: 'production',
  cargo: 'delivery', export: 'export', freight: 'export', storage: 'export', customs_duty: 'export', broker: 'export',
};
/** Varyant kodundaki cinsiyet harfi: CGT-E-BEYAZ-M */
export const GENDER_CODE = { women: 'K', men: 'E', unisex: 'U', kids: 'C' } as const;
const GENDER_NAME = { women: 'Kadın', men: 'Erkek', unisex: 'Unisex', kids: 'Çocuk' } as const;
const CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP', 'CHF', 'CNY'] as const;

/** Golf t-shirt gibi yeni bir model için başlangıç kalemleri (tutarlar sıfır; doldurulacak) */
export const TEMPLATE = [
  { stage: 'production', type: 'fabric', name: 'Kumaş', qty: 1, unit: 'metre' },
  { stage: 'production', type: 'logo', name: 'Logo (nakış / baskı)', qty: 1, unit: 'adet' },
  { stage: 'production', type: 'ribbon', name: 'Şerit', qty: 1, unit: 'metre' },
  { stage: 'production', type: 'labor', name: 'İşçilik (kesim, dikim, düğme)', qty: 1, unit: 'adet' },
  { stage: 'delivery', type: 'cargo', name: 'Kargo (atölyeden depoya)', qty: 1, unit: 'adet' },
  { stage: 'export', type: 'export', name: 'İhracat masrafı (gümrük müşaviri, belgeler)', qty: 1, unit: 'adet' },
  { stage: 'export', type: 'freight', name: 'Yurt dışı nakliye', qty: 1, unit: 'adet' },
  { stage: 'export', type: 'storage', name: 'Depo (yurt dışı)', qty: 1, unit: 'adet' },
] as const;

const itemSchema = z.object({
  stage: z.enum(STAGES),
  type: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1, 'Kalem adı girin').max(120),
  qty: z.number().min(0).max(100000),
  unit: z.string().trim().min(1).max(20).default('adet'),
  unitPrice: z.number().min(0).max(1e9),
  currency: z.enum(CURRENCIES).default('TRY'),
  supplierId: z.number().int().positive().nullish(),
});

async function fxToday(q: Queryable, codes: string[], date = todayTr()) {
  const out: Record<string, { rate: number; date: string } | null> = { TRY: { rate: 1, date } };
  for (const c of new Set(codes)) if (c !== 'TRY') out[c] = await rateOn(q, c, date);
  return out;
}

/** Varyant adından asorti hücresi: "Erkek / Beyaz / M" → satır "Erkek / Beyaz", beden "M" */
export function cellOf(variant: string | null, name: string) {
  const parts = (variant ?? name).split(' / ').map((x) => x.trim());
  return parts.length > 1 ? { row: parts.slice(0, -1).join(' / '), size: parts[parts.length - 1]! } : { row: parts[0]!, size: '' };
}

/**
 * Asorti durumu (ana depo stoğuyla): her satırda tam asorti sayısı = min(stok ÷ oran) ve oranı bozan artanlar.
 * Örn. oran 1-2-2-1, stok 9-16-19-7 → 7 tam asorti; artan S 2, M 2, L 5 → bozuk.
 */
export async function assortStatus(q: Queryable, model?: string) {
  const ratios = await q.query<{ model: string; row_key: string; size: string; ratio: number }>(
    'SELECT model, row_key, size, ratio FROM model_assort WHERE ($1::text IS NULL OR model = $1) AND ratio > 0',
    [model ?? null],
  );
  if (!ratios.length) return [];
  const prods = await q.query<{ id: number; model: string; variant: string | null; name: string; on_hand: number }>(
    `SELECT p.id, p.model, p.variant, p.name, COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.location = 'main'), 0)::int on_hand
     FROM products p WHERE p.active AND p.model = ANY($1::text[])`,
    [[...new Set(ratios.map((r) => r.model))]],
  );
  type Cell = { size: string; ratio: number; stock: number; leftover: number };
  const rows = new Map<string, { model: string; row: string; cells: Map<string, Cell> }>();
  const keyOf = (m: string, r: string) => `${m}\u0000${r}`;
  for (const r of ratios) {
    const k = keyOf(r.model, r.row_key);
    if (!rows.has(k)) rows.set(k, { model: r.model, row: r.row_key, cells: new Map() });
    rows.get(k)!.cells.set(r.size, { size: r.size, ratio: Number(r.ratio), stock: 0, leftover: 0 });
  }
  for (const p of prods) {
    const c = cellOf(p.variant, p.name);
    const row = rows.get(keyOf(p.model, c.row));
    if (!row) continue; // bu satır için asorti tanımlı değil
    const cell = row.cells.get(c.size) ?? { size: c.size, ratio: 0, stock: 0, leftover: 0 };
    cell.stock += Number(p.on_hand);
    row.cells.set(c.size, cell);
  }
  return [...rows.values()].map((r) => {
    const cells = [...r.cells.values()];
    const withRatio = cells.filter((c) => c.ratio > 0);
    const packs = withRatio.length ? Math.max(0, Math.min(...withRatio.map((c) => Math.floor(Math.max(0, c.stock) / c.ratio)))) : 0;
    for (const c of cells) c.leftover = c.stock - packs * c.ratio;
    const leftover = cells.reduce((t, c) => t + Math.max(0, c.leftover), 0);
    return { model: r.model, row: r.row, packs, ratio: withRatio.map((c) => `${c.ratio}${c.size}`).join('-'), cells, leftover, broken: leftover > 0 };
  });
}

export async function recipe(q: Queryable, model: string) {
  const items = (
    await q.query<Row>(
      `SELECT i.id, i.stage, i.type, i.name, i.qty, i.unit, i.unit_price "unitPrice", i.currency, i.supplier_id "supplierId", s.name "supplierName"
       FROM cost_items i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE i.model = $1 ORDER BY i.sort, i.id`,
      [model],
    )
  ).map((r) => ({ ...r, stage: r.stage as string, currency: r.currency as string, qty: Number(r.qty), unitPrice: Number(r.unitPrice) }));
  const variants = await q.query<Row>(
    `SELECT p.id, p.code, p.name, p.variant, p.list_price "listPrice", p.export_price "exportPrice", p.export_currency "exportCurrency",
            p.gender, p.retail_price "retailPrice", p.retail_currency "retailCurrency", p.avg_cost "avgCost", p.active, COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.location = 'main'), 0) "onHand"
     FROM products p WHERE p.model = $1 ORDER BY p.id`,
    [model],
  );
  const [card] = await q.query<{ batch_qty: number }>('SELECT batch_qty FROM model_cards WHERE model = $1', [model]);
  const batchQty = Number(card?.batch_qty ?? 1);
  const assort = (await q.query<{ rowKey: string; size: string; ratio: number }>('SELECT row_key "rowKey", size, ratio FROM model_assort WHERE model = $1', [model])).map((r) => ({
    ...r,
    ratio: Number(r.ratio),
  }));
  const loc = await stockByLocation(q, variants.map((v) => v.id as number));
  const fx = await fxToday(q, [...items.map((i) => i.currency as string), ...variants.map((v) => (v.exportCurrency as string) ?? 'TRY'), 'USD', 'EUR']);
  const missing = [...new Set(items.filter((i) => !fx[i.currency as string]).map((i) => i.currency as string))];
  // kalem başına adet başı TL (kuruş) ve aşama toplamları; kart bir partinin toplamıyla girildiyse parti adedine bölünür
  const lines = items.map((i) => {
    const r = fx[i.currency as string]?.rate ?? null;
    return { ...i, try: r == null ? null : Math.round((i.qty * i.unitPrice * r * 100) / batchQty) };
  });
  const stage = Object.fromEntries(STAGES.map((s) => [s, lines.filter((l) => l.stage === s).reduce((t, l) => t + (l.try ?? 0), 0)])) as Record<(typeof STAGES)[number], number>;
  const atWorkshop = stage.production;
  const domestic = stage.production + stage.delivery; // depoya giriş (Türkiye)
  const abroad = domestic + stage.export; // yurt dışı teslim
  const inFx = (kurus: number, c: string) => (fx[c] ? kurus / 100 / fx[c]!.rate : null);
  return {
    model,
    batchQty,
    assort,
    assortStatus: await assortStatus(q, model),
    items: lines,
    fx,
    missingFx: missing,
    totals: {
      stage,
      atWorkshop,
      domestic,
      abroad,
      domesticUsd: inFx(domestic, 'USD'),
      abroadUsd: inFx(abroad, 'USD'),
      abroadEur: inFx(abroad, 'EUR'),
    },
    variants: variants.map((v) => {
      const listPrice = v.listPrice == null ? null : Number(v.listPrice);
      const exportPrice = v.exportPrice == null ? null : Number(v.exportPrice);
      const ec = (v.exportCurrency as string) ?? 'USD';
      const exportTry = exportPrice != null && fx[ec] ? Math.round(exportPrice * fx[ec]!.rate * 100) : null;
      const retailPrice = v.retailPrice == null ? null : Number(v.retailPrice);
      // gerçekleşen (stok ortalaması); 0 ise parti masrafsız girilmiştir → kart maliyeti kullanılır
      const actual = v.avgCost == null || Number(v.avgCost) <= 0 ? null : Number(v.avgCost);
      return {
        ...v,
        listPrice,
        exportPrice,
        exportCurrency: v.exportPrice == null ? null : ec,
        retailPrice,
        retailCurrency: retailPrice == null ? null : ((v.retailCurrency as string) ?? 'TRY'),
        avgCost: actual,
        onHand: Number(v.onHand),
        consignQty: loc.get(v.id as number)?.consign ?? 0,
        abroadQty: loc.get(v.id as number)?.abroad ?? 0,
        // yurt içi kâr: liste fiyatı − (gerçekleşen yoksa kart) Türkiye maliyeti
        domesticMargin: listPrice != null && listPrice > 0 ? (listPrice - (actual ?? domestic)) / listPrice : null,
        exportTry,
        exportMargin: exportTry ? (exportTry - ((actual ?? domestic) + stage.export)) / exportTry : null,
      };
    }),
  };
}

export function registerModels(app: FastifyInstance, { db, currentUser }: { db: Db; currentUser?: (r: object) => { id: number } | null }) {
  app.get('/api/models', async () => {
    const rows = await db.query<{ model: string; n: number; active: number; source: string | null; on_hand: number; cat: string | null; gender: string | null }>(
      `SELECT p.model, COUNT(*)::int n, COUNT(*) FILTER (WHERE p.active)::int active, MAX(p.source) source, MAX(p.category) cat,
              CASE WHEN COUNT(DISTINCT p.gender) = 1 THEN MAX(p.gender) END gender,
              COALESCE(SUM((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.location = 'main')), 0)::int on_hand
       FROM products p WHERE p.model IS NOT NULL GROUP BY p.model
       UNION ALL
       SELECT DISTINCT i.model, 0, 0, NULL, NULL, NULL, 0 FROM cost_items i WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.model = i.model)
       ORDER BY 1`,
    );
    const out = [];
    for (const r of rows) {
      const rc = await recipe(db, r.model);
      out.push({ model: r.model, variants: r.n, activeVariants: r.active, source: r.source, category: r.cat, gender: r.gender, onHand: r.on_hand, items: rc.items.length, domestic: rc.totals.domestic, abroad: rc.totals.abroad, abroadUsd: rc.totals.abroadUsd });
    }
    return out;
  });

  app.get('/api/models/recipe', async (req) => {
    const { model } = z.object({ model: z.string().trim().min(1).max(80) }).parse(req.query);
    return recipe(db, model);
  });

  app.get('/api/models/template', async () => TEMPLATE);

  app.put('/api/models/recipe', async (req) => {
    const b = z
      .object({ model: z.string().trim().min(1, 'Model adı girin').max(80), items: z.array(itemSchema).max(60), batchQty: z.number().int().min(1).max(1_000_000).default(1) })
      .parse(req.body);
    await db.tx(async (q) => {
      await q.query('DELETE FROM cost_items WHERE model = $1', [b.model]);
      await q.query('INSERT INTO model_cards(model, batch_qty) VALUES ($1, $2) ON CONFLICT (model) DO UPDATE SET batch_qty = $2', [b.model, b.batchQty]);
      let sort = 0;
      for (const i of b.items)
        await q.query(
          'INSERT INTO cost_items(model, stage, type, name, qty, unit, unit_price, currency, supplier_id, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
          [b.model, i.stage, i.type, i.name, i.qty, i.unit, i.unitPrice, i.currency, i.supplierId ?? null, sort++],
        );
    });
    return recipe(db, b.model);
  });

  /** Varyant fiyatlarını toplu kaydet (yurt içi toptan, tavsiye perakende, ihracat); yalnız bu modelin ürünleri */
  app.put('/api/models/prices', async (req) => {
    const b = z
      .object({
        model: z.string().trim().min(1).max(80),
        items: z
          .array(
            z.object({
              id: z.number().int().positive(),
              listPrice: z.number().int().min(0).nullable(),
              retailPrice: z.number().min(0).nullable(),
              retailCurrency: z.enum(['TRY', 'USD', 'EUR', 'GBP']).nullable(),
              exportPrice: z.number().min(0).nullable(),
              exportCurrency: z.enum(['USD', 'EUR', 'GBP']).nullable(),
            }),
          )
          .max(500),
      })
      .parse(req.body);
    await db.tx(async (q) => {
      for (const i of b.items) {
        const r = await q.query(
          `UPDATE products SET list_price = $3, retail_price = $4, retail_currency = $5, export_price = $6, export_currency = $7
           WHERE id = $1 AND model = $2 RETURNING id`,
          [i.id, b.model, i.listPrice, i.retailPrice, i.retailPrice == null ? null : (i.retailCurrency ?? 'TRY'), i.exportPrice, i.exportPrice == null ? null : (i.exportCurrency ?? 'USD')],
        );
        if (!r.length) throw fail(400, 'Ürün bu modele ait değil');
      }
    });
    return recipe(db, b.model);
  });

  /** Stoğu toplu düzelt (sayım): her varyant için yeni miktar; fark 'adjust' hareketi olarak, kim / ne zaman ile yazılır */
  app.put('/api/models/stock', async (req) => {
    const b = z
      .object({
        model: z.string().trim().min(1).max(80),
        date: daySchema,
        note: optText(200),
        items: z.array(z.object({ id: z.number().int().positive(), counted: z.number().int().min(0).max(10_000_000) })).max(500),
      })
      .parse(req.body);
    const by = currentUser?.(req)?.id ?? null;
    const changed: { code: string; from: number; to: number }[] = [];
    await db.tx(async (q) => {
      const rc = await recipe(q, b.model);
      for (const i of b.items) {
        const [p] = await q.query<{ code: string; avg_cost: number | null; on_hand: number }>(
          `SELECT p.code, p.avg_cost, COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.location = 'main'), 0)::int on_hand
           FROM products p WHERE p.id = $1 AND p.model = $2 FOR UPDATE`,
          [i.id, b.model],
        );
        if (!p) throw fail(400, 'Ürün bu modele ait değil');
        const delta = i.counted - Number(p.on_hand);
        if (!delta) continue;
        // artışta ortalama maliyet yoksa maliyet kartının Türkiye maliyeti kullanılır
        const cardCost = delta > 0 && !(Number(p.avg_cost) > 0) && rc.totals.domestic > 0 ? rc.totals.domestic : null;
        await q.query(
          `INSERT INTO stock_moves(product_id, date, qty, kind, unit_cost, fixed_cost, note, created_by) VALUES ($1,$2,$3,'adjust',$4,$5,$6,$7)`,
          [i.id, b.date, delta, cardCost, cardCost != null, [`Stok düzeltme: ${p.on_hand} → ${i.counted}`, b.note].filter(Boolean).join(' · '), by],
        );
        await recalc(q, [i.id]);
        changed.push({ code: p.code, from: Number(p.on_hand), to: i.counted });
      }
    });
    return { changed, recipe: await recipe(db, b.model) };
  });

  /** Modelin elle stok değişiklikleri (en yeni önce) */
  app.get('/api/models/stock-log', async (req) => {
    const { model } = z.object({ model: z.string().trim().min(1).max(80) }).parse(req.query);
    return db.query<Row>(
      `SELECT m.id, m.date, m.qty, m.note, m.created_at "createdAt", p.code, p.variant, u.name "userName"
       FROM stock_moves m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.created_by
       WHERE p.model = $1 AND m.kind = 'adjust' ORDER BY m.created_at DESC, m.id DESC LIMIT 300`,
      [model],
    );
  });

  /** Asorti oranlarını kaydet (satır × beden); 0 ya da boş = asortide yok */
  app.put('/api/models/assort', async (req) => {
    const b = z
      .object({
        model: z.string().trim().min(1).max(80),
        items: z.array(z.object({ rowKey: z.string().trim().min(1).max(120), size: z.string().trim().max(20), ratio: z.number().int().min(0).max(1000) })).max(500),
      })
      .parse(req.body);
    await db.tx(async (q) => {
      await q.query('DELETE FROM model_assort WHERE model = $1', [b.model]);
      for (const i of b.items.filter((x) => x.ratio > 0))
        await q.query('INSERT INTO model_assort(model, row_key, size, ratio) VALUES ($1,$2,$3,$4) ON CONFLICT (model, row_key, size) DO UPDATE SET ratio = $4', [b.model, i.rowKey, i.size, i.ratio]);
    });
    return recipe(db, b.model);
  });

  /** Model adını değiştir (varyantlar ve maliyet kartı birlikte) */
  app.post('/api/models/rename', async (req) => {
    const b = z.object({ from: z.string().trim().min(1), to: z.string().trim().min(1).max(80) }).parse(req.body);
    await db.tx(async (q) => {
      await q.query('UPDATE products SET model = $2 WHERE model = $1', [b.from, b.to]);
      await q.query('UPDATE cost_items SET model = $2 WHERE model = $1', [b.from, b.to]);
      await q.query('DELETE FROM model_cards WHERE model = $1', [b.to]);
      await q.query('UPDATE model_cards SET model = $2 WHERE model = $1', [b.from, b.to]);
      await q.query('DELETE FROM model_assort WHERE model = $1', [b.to]);
      await q.query('UPDATE model_assort SET model = $2 WHERE model = $1', [b.from, b.to]);
    });
    return { ok: true };
  });

  /** Renk × beden varyantlarını toplu aç: kod ÖNEK-[CİNSİYET]-RENK-BEDEN (var olan kod atlanır) */
  app.post('/api/models/variants', async (req) => {
    const b = z
      .object({
        model: z.string().trim().min(1, 'Model adı girin').max(80),
        codePrefix: z.string().trim().min(1, 'Kod öneki girin').max(12),
        colors: z.array(z.string().trim().min(1).max(30)).max(30).default([]),
        sizes: z.array(z.string().trim().min(1).max(10)).max(20).default([]),
        category: optText(60),
        unit: z.string().trim().min(1).max(20).default('adet'),
        vatRate: z.number().min(0).max(100).default(20),
        listPrice: z.number().int().min(0).nullish(),
        exportPrice: z.number().min(0).nullish(),
        exportCurrency: z.enum(['USD', 'EUR', 'GBP']).nullish(),
        gender: z.enum(['women', 'men', 'unisex', 'kids']).nullish(),
        retailPrice: z.number().min(0).nullish(), // tavsiye edilen perakende (KDV dahil)
        retailCurrency: z.enum(['TRY', 'USD', 'EUR', 'GBP']).nullish(),
        source: z.enum(['import', 'fason', 'local']).default('fason'),
        sellable: z.boolean().default(false), // varyant hazır olana kadar portalda görünmesin
      })
      .parse(req.body);
    const colors = b.colors.length ? b.colors : [''];
    const sizes = b.sizes.length ? b.sizes : [''];
    if (colors.length * sizes.length > 200) throw fail(400, 'En çok 200 varyant');
    const slug = (s: string) =>
      s
        .toLocaleUpperCase('tr')
        .replace(/Ç/g, 'C').replace(/Ğ/g, 'G').replace(/İ/g, 'I').replace(/Ö/g, 'O').replace(/Ş/g, 'S').replace(/Ü/g, 'U')
        .replace(/[^A-Z0-9]+/g, '');
    const g = b.gender ?? null;
    const created: string[] = [];
    const skipped: string[] = [];
    await db.tx(async (q) => {
      for (const c of colors)
        for (const s of sizes) {
          const code = [b.codePrefix.toUpperCase(), g ? GENDER_CODE[g] : '', slug(c), slug(s)].filter(Boolean).join('-');
          if ((await q.query('SELECT 1 FROM products WHERE lower(code) = lower($1)', [code])).length) {
            skipped.push(code);
            continue;
          }
          const variant = [g ? GENDER_NAME[g] : '', c, s].filter(Boolean).join(' / ') || null;
          await q.query(
            `INSERT INTO products(code, name, kind, category, unit, vat_rate, list_price, sellable, source, model, variant, export_price, export_currency, gender, retail_price, retail_currency)
             VALUES ($1,$2,'sale',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
            [code, [b.model, variant].filter(Boolean).join(' · '), b.category ?? null, b.unit, b.vatRate, b.listPrice ?? null, b.sellable, b.source, b.model, variant,
              b.exportPrice ?? null, b.exportPrice != null ? (b.exportCurrency ?? 'USD') : null,
              b.gender ?? null, b.retailPrice ?? null, b.retailPrice != null ? (b.retailCurrency ?? 'TRY') : null],
          );
          created.push(code);
        }
    });
    return { created, skipped };
  });
}
