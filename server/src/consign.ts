import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Queryable } from './db.js';
import { recalc } from './costing.js';
import { stockAt } from './dispatches.js';
import { daySchema, fail, idParam, optText, type Row } from './lib.js';

/**
 * Stok yerleri (15.12.2026): ana depo, konsinye (mağazada duran, hâlâ bizim mal) ve yurt dışı depo.
 * Transfer iki hareket yazar (kaynaktan −, hedefe +); toplam stok ve ortalama maliyet değişmez.
 * Konsinye satış transfer değildir: mağaza bildirir, konsinye stoktan irsaliye kesilir (dispatches.consign) ve faturalanır.
 */
export const TRANSFER_TYPES = {
  consign_out: { from: 'main', to: 'consign', label: 'Konsinyeye verildi' },
  consign_return: { from: 'consign', to: 'main', label: 'Konsinyeden iade' },
  abroad_out: { from: 'main', to: 'abroad', label: 'Yurt dışı depoya gönderildi' },
  abroad_return: { from: 'abroad', to: 'main', label: 'Yurt dışı depodan geri' },
  cash_sale: { from: 'main', to: null, label: 'Elden satış (faturasız)' },
  gift: { from: 'main', to: null, label: 'Hediye' },
} as const;
type TType = keyof typeof TRANSFER_TYPES;
type Loc = 'main' | 'consign' | 'abroad';

/** Ürün başına yerlere göre adet: depo, konsinye (toplam), yurt dışı */
export async function stockByLocation(q: Queryable, productIds: number[]) {
  if (!productIds.length) return new Map<number, { main: number; consign: number; abroad: number }>();
  const rows = await q.query<{ product_id: number; location: Loc; n: number }>(
    `SELECT product_id, location, SUM(qty)::int n FROM stock_moves WHERE product_id = ANY($1::int[]) GROUP BY 1, 2`,
    [productIds],
  );
  const out = new Map(productIds.map((id) => [id, { main: 0, consign: 0, abroad: 0 }]));
  for (const r of rows) out.get(r.product_id)![r.location] = Number(r.n);
  return out;
}

export function registerConsign(app: FastifyInstance, { db, currentUser }: { db: Db; currentUser?: (r: object) => { id: number } | null }) {
  /** Konsinye ve yurt dışı stok: yer (mağaza / yurt dışı) × ürün */
  app.get('/api/locations', async () => {
    const rows = await db.query<Row & { qty: number }>(
      `SELECT m.location, m.customer_id "customerId", c.name "customerName", p.id "productId", p.code, p.name, p.model, p.variant,
              p.list_price "listPrice", p.avg_cost "avgCost", SUM(m.qty)::int qty
       FROM stock_moves m JOIN products p ON p.id = m.product_id LEFT JOIN customers c ON c.id = m.customer_id
       WHERE m.location <> 'main'
       GROUP BY m.location, m.customer_id, c.name, p.id HAVING SUM(m.qty) <> 0
       ORDER BY m.location, c.name, p.model, p.id`,
    );
    // değer: gerçek ortalama maliyet; yoksa (0 / boş) modelin maliyet kartı (Türkiye maliyeti) — Tekstil paneliyle aynı
    const { recipe } = await import('./models.js');
    const card = new Map<string, number>();
    for (const m of new Set(rows.map((r) => r.model as string | null).filter((x): x is string => !!x))) card.set(m, (await recipe(db, m)).totals.domestic);
    return rows.map((r) => {
      const avg = r.avgCost == null ? null : Number(r.avgCost);
      const unitCost = avg != null && avg > 0 ? avg : r.model ? (card.get(r.model as string) ?? null) : avg;
      return { ...r, qty: Number(r.qty), avgCost: unitCost };
    });
  });

  /** Transfer geçmişi */
  app.get('/api/transfers', async () =>
    db.query(
      `SELECT t.id, t.date, t.type, t.customer_id "customerId", c.name "customerName", t.note, t.created_at "createdAt", u.name "userName",
              t.amount::float8 amount, t.party, t.pay_method "payMethod",
              COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.transfer_id = t.id AND m.qty > 0), (SELECT -SUM(m.qty) FROM stock_moves m WHERE m.transfer_id = t.id), 0)::int qty,
              (SELECT ROUND(COALESCE(SUM(-m.qty * m.unit_cost), 0)) FROM stock_moves m WHERE m.transfer_id = t.id AND m.qty < 0 AND t.type IN ('cash_sale','gift'))::float8 cost
       FROM stock_transfers t LEFT JOIN customers c ON c.id = t.customer_id LEFT JOIN users u ON u.id = t.created_by
       ORDER BY t.date DESC, t.id DESC LIMIT 300`,
    ),
  );

  /** Mal ver / iade al / yurt dışına gönder / geri al */
  app.post('/api/transfers', async (req) => {
    const b = z
      .object({
        type: z.enum(Object.keys(TRANSFER_TYPES) as [TType, ...TType[]]),
        date: daySchema,
        customerId: z.number().int().positive().nullish(),
        note: optText(200),
        amount: z.number().int().min(0).max(1e13).nullish(), // elden satışta alınan tutar (kuruş)
        party: optText(120), // alıcı / hediye edilen
        payMethod: z.enum(['cash', 'transfer', 'card']).nullish(),
        lines: z
          .array(z.object({ productId: z.number().int().positive(), qty: z.number().int().positive().max(1_000_000) }))
          .min(1, 'En az bir ürün girin')
          .max(500),
      })
      .parse(req.body);
    const t = TRANSFER_TYPES[b.type];
    const consign = t.from === 'consign' || t.to === 'consign';
    if (consign && !b.customerId) throw fail(400, 'Mağazayı seçin');
    if (b.type === 'cash_sale' && b.amount == null) throw fail(400, 'Alınan tutarı girin');
    const customerId = consign ? b.customerId! : null;
    return db.tx(async (q) => {
      if (customerId) {
        const [c] = await q.query<{ kind: string }>('SELECT kind FROM customers WHERE id = $1', [customerId]);
        if (!c) throw fail(404, 'Müşteri bulunamadı');
        if (c.kind === 'chain') throw fail(400, 'Konsinye mal zincire değil, mağazaya (şubeye) verilir');
      }
      const need = new Map<number, number>();
      for (const l of b.lines) need.set(l.productId, (need.get(l.productId) ?? 0) + l.qty);
      for (const [pid, qty] of need) {
        const have = await stockAt(q, pid, t.from, t.from === 'consign' ? customerId : null);
        if (qty > have) {
          const [p] = await q.query<{ code: string }>('SELECT code FROM products WHERE id = $1', [pid]);
          const where = t.from === 'main' ? 'depoda' : t.from === 'consign' ? 'mağazada' : 'yurt dışı depoda';
          throw fail(400, `${p?.code ?? '#' + pid}: ${where} ${have} adet var, ${qty} aktarılamaz`);
        }
      }
      const [{ id }] = await q.query<{ id: number }>(
        'INSERT INTO stock_transfers(date, type, customer_id, note, created_by, amount, party, pay_method) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [b.date, b.type, customerId, b.note, currentUser?.(req)?.id ?? null, b.type === 'cash_sale' ? b.amount : null, b.party, b.type === 'cash_sale' ? (b.payMethod ?? 'cash') : null],
      );
      for (const [pid, qty] of need) {
        for (const [loc, sign] of ([[t.from, -1], [t.to, 1]] as const).filter((x): x is readonly [Loc, -1 | 1] => x[0] != null))
          await q.query(
            `INSERT INTO stock_moves(product_id, date, qty, kind, location, customer_id, transfer_id, created_by, note) VALUES ($1,$2,$3,'transfer',$4,$5,$6,$7,$8)`,
            [pid, b.date, sign * qty, loc, loc === 'consign' ? customerId : null, id, currentUser?.(req)?.id ?? null, [t.label, b.party].filter(Boolean).join(' · ')],
          );
      }
      await recalc(q, [...need.keys()]);
      return { id };
    });
  });

  /** Transferi geri al (yanlış girildiyse) */
  app.delete('/api/transfers/:id', async (req) => {
    const id = idParam(req.params);
    return db.tx(async (q) => {
      const moves = await q.query<{ product_id: number; location: Loc; customer_id: number | null; qty: number }>(
        'SELECT product_id, location, customer_id, qty FROM stock_moves WHERE transfer_id = $1',
        [id],
      );
      if (!moves.length) throw fail(404, 'Transfer bulunamadı');
      // hedefe giren mal hâlâ orada mı (satılmış / geri gönderilmişse silinemez)
      for (const m of moves.filter((x) => x.qty > 0)) {
        const have = await stockAt(q, m.product_id, m.location, m.customer_id);
        if (have < m.qty) throw fail(400, 'Bu transferdeki mal sonradan satılmış ya da taşınmış; geri alınamaz. Ters transfer yapın.');
      }
      await q.query('DELETE FROM stock_transfers WHERE id = $1', [id]);
      await recalc(q, [...new Set(moves.map((m) => m.product_id))]);
      return { ok: true };
    });
  });
}
