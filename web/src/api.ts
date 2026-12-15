/** Sunucu API'si: tipler ve çağrılar. Tutarlar kuruş. */

export type CustomerKind = 'chain' | 'branch' | 'single';
export type CustomerStatus = 'customer' | 'prospect';
export const STATUS_LABEL: Record<CustomerStatus, string> = { customer: 'Müşteri', prospect: 'Müşteri adayı' };
export interface Customer {
  id: number;
  code: string | null;
  name: string;
  kind: CustomerKind;
  /** Müşteri türü (Ayarlar › Müşteri türleri): Kafe, Veteriner, Yoga Stüdyosu… */
  typeId: number | null;
  typeName: string | null;
  /** Müşteri ya da müşteri adayı (adaya ilk sipariş girilince müşteri olur) */
  status: CustomerStatus;
  parentId: number | null;
  parentName: string | null;
  billTo: 'self' | 'parent';
  legalName: string | null;
  taxId: string | null;
  taxOffice: string | null;
  address: string | null;
  city: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  paymentDays: number;
  /** İndirim %: satışta fiyata uygulanır; 0 = indirim yok (şubede 0 ise zincirin indirimi) */
  discount: number;
  parentDiscount: number | null;
  openingBalance: number;
  openingDate: string | null;
  note: string | null;
  active: boolean;
  branchCount: number;
  balance: number | null;
  billable: boolean;
}
export type CustomerInput = Omit<Customer, 'id' | 'typeName' | 'parentName' | 'parentDiscount' | 'branchCount' | 'balance' | 'billable'>;
export interface FxState {
  base: string;
  available: Record<string, string>;
  currencies: { code: string; name: string; date: string | null; buying: number | null; selling: number | null; prevBuying: number | null }[];
  lastSync: string | null;
  lastError: string | null;
}
export interface CustomerType {
  id: number;
  name: string;
  sort: number;
  active: boolean;
  customerCount: number;
}

export interface Product {
  id: number;
  code: string;
  name: string;
  kind: 'sale' | 'promo';
  category: string | null;
  description: string | null;
  unit: string;
  vatRate: number;
  listPrice: number | null;
  chainId: number | null;
  chainName: string | null;
  minQty: number | null;
  image: string | null;
  active: boolean;
  /** Müşteri portalında (cepten) sipariş verilebilir */
  sellable: boolean;
  /** Nereden: ithal / fason üretim / yerel alım */
  source: 'import' | 'fason' | 'local';
  /** Ürün ailesi (ör. "Golf T-shirt"): maliyet kartı modele bağlı */
  model: string | null;
  /** ör. "Beyaz / M" */
  variant: string | null;
  exportPrice: number | null;
  exportCurrency: 'USD' | 'EUR' | 'GBP' | null;
  /** Kadın / erkek / unisex / çocuk */
  gender: Gender | null;
  /** Tavsiye edilen perakende satış fiyatı (KDV dahil) */
  retailPrice: number | null;
  retailCurrency: 'TRY' | 'USD' | 'EUR' | 'GBP' | null;
  avgCost: number | null;
  onHand: number;
  onOrder: number;
  committed: number;
}
export type ProductInput = Omit<Product, 'id' | 'chainName' | 'avgCost' | 'onHand' | 'onOrder' | 'committed'>;

export interface CatalogItem {
  id: number;
  code: string;
  name: string;
  kind: 'sale' | 'promo';
  category: string | null;
  unit: string;
  vatRate: number;
  listPrice: number | null;
  /** İndirimsiz fiyat (özel fiyat, yoksa liste) */
  basePrice: number | null;
  /** Müşteriye satış fiyatı: basePrice − indirim */
  price: number | null;
  /** Uygulanan müşteri indirimi % (0 = yok) */
  discount: number;
  special: boolean;
  onHand: number;
  chainId: number | null;
  image: string | null;
}

export interface Supplier {
  id: number;
  name: string;
  kind: 'china' | 'temu' | 'broker' | 'local' | 'other' | 'workshop' | 'material';
  contact: string | null;
  costType: 'direct' | 'invoice';
  phone: string | null;
  contactName: string | null;
  note: string | null;
  active: boolean;
  lotCount: number;
}

export type CostType = 'freight' | 'customs_duty' | 'import_vat' | 'broker' | 'cargo' | 'other' | 'fabric' | 'logo' | 'ribbon' | 'labor' | 'packaging' | 'export' | 'storage';
export type CostStage = 'production' | 'delivery' | 'export';
export interface CostItem {
  id?: number;
  stage: CostStage;
  type: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  currency: string;
  supplierId: number | null;
  supplierName?: string | null;
  /** bir adet için ₺ (kuruş) */
  try?: number | null;
}
export interface ModelSummary {
  model: string;
  variants: number;
  activeVariants: number;
  source: Product['source'] | null;
  category: string | null;
  gender: Gender | null;
  onHand: number;
  items: number;
  domestic: number;
  abroad: number;
  abroadUsd: number | null;
}
export interface ModelVariant {
  id: number;
  code: string;
  name: string;
  variant: string | null;
  listPrice: number | null;
  exportPrice: number | null;
  exportCurrency: string | null;
  gender: Gender | null;
  retailPrice: number | null;
  retailCurrency: string | null;
  avgCost: number | null;
  active: boolean;
  /** Ana depo */
  onHand: number;
  /** Mağazalarda konsinye (hâlâ bizim) */
  consignQty: number;
  /** Yurt dışı depo */
  abroadQty: number;
  domesticMargin: number | null;
  exportTry: number | null;
  exportMargin: number | null;
}
export interface ModelRecipe {
  model: string;
  /** Kart kaç adet için girildi (1 = kalemler adet başı) */
  batchQty: number;
  /** Asorti oranları: satır (ör. "Erkek / Mavi") × beden */
  assort: { rowKey: string; size: string; ratio: number }[];
  assortStatus: AssortRow[];
  items: CostItem[];
  fx: Record<string, { rate: number; date: string } | null>;
  missingFx: string[];
  totals: { stage: Record<CostStage, number>; atWorkshop: number; domestic: number; abroad: number; domesticUsd: number | null; abroadUsd: number | null; abroadEur: number | null };
  variants: ModelVariant[];
}
export interface LotSummary {
  id: number;
  no: string;
  date: string;
  kind: 'import' | 'temu' | 'local' | 'fason';
  currency: string;
  fxRate: number;
  status: 'ordered' | 'received';
  expectedDate: string | null;
  receivedDate: string | null;
  supplierName: string | null;
  qty: number;
  lineCount: number;
  goods: number;
  extra: number;
  landed: number;
  importVat: number;
}
export interface LotDetail {
  id: number;
  no: string;
  date: string;
  supplierId: number | null;
  supplierName: string | null;
  kind: 'import' | 'temu' | 'local' | 'fason';
  currency: 'USD' | 'CNY' | 'EUR' | 'TRY';
  fxRate: number;
  allocation: 'value' | 'qty';
  status: 'ordered' | 'received';
  expectedDate: string | null;
  receivedDate: string | null;
  note: string | null;
  lines: { id: number; productId: number; code: string; name: string; qty: number; unitPriceFx: number; goods: number; extra: number; unitCost: number }[];
  costs: {
    id: number;
    type: CostType;
    description: string | null;
    amount: number;
    supplierId: number | null;
    supplierName: string | null;
    date: string | null;
    currency: string;
    amountFx: number | string | null;
    fxRate: number | string | null;
  }[];
  totals: { goods: number; extra: number; importVat: number; landed: number; qty: number };
}
export interface LotInput {
  date: string;
  supplierId: number | null;
  kind: LotDetail['kind'];
  currency: LotDetail['currency'];
  fxRate: number;
  allocation: LotDetail['allocation'];
  expectedDate: string | null;
  note: string | null;
  lines: { productId: number; qty: number; unitPriceFx: number }[];
  costs: { type: CostType; description: string | null; amount: number; supplierId: number | null; date: string | null; currency?: string; amountFx?: number | null; fxRate?: number | null }[];
}

export type OrderStatus = 'open' | 'partial' | 'shipped' | 'delivered' | 'closed' | 'cancelled';
/** Liste süzgeci: pending = bekleyenler (açık + kısmi sevk) */
export type OrderFilter = 'pending' | 'all' | OrderStatus;
export interface OrderListQuery {
  status?: OrderFilter;
  portal?: boolean;
  customerId?: number;
  q?: string;
  from?: string;
  to?: string;
  /** 500 sınırı olmadan (çıktı için) */
  all?: boolean;
}
export type Channel = 'panel' | 'phone' | 'whatsapp' | 'email' | 'excel' | 'portal';
export interface OrderSummary {
  id: number;
  no: string;
  date: string;
  channel: Channel;
  cancelled: boolean;
  requestedDate: string | null;
  customerRef: string | null;
  batch: string | null;
  customerId: number;
  customerName: string;
  chainName: string | null;
  qty: number;
  shipped: number;
  total: number;
  status: OrderStatus;
  deliveredAt: string | null;
  /** Teslim edildi yapılabilir (sevk edilmiş) */
  deliverable: boolean;
  portalUser: string | null;
  isNew: boolean;
}
export interface PortalUser {
  id: number;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  active: boolean;
  seePrices: boolean;
  lastLogin: string | null;
  customers: { id: number; name: string; kind: CustomerKind }[];
}
export interface PortalUserInput {
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  active: boolean;
  seePrices: boolean;
  password?: string | null;
  customerIds: number[];
}
export interface OrderDetail {
  id: number;
  no: string;
  date: string;
  customerId: number;
  customerName: string;
  customerKind: CustomerKind;
  chainName: string | null;
  channel: Channel;
  cancelled: boolean;
  requestedDate: string | null;
  customerRef: string | null;
  note: string | null;
  status: OrderStatus;
  deliveredAt: string | null;
  total: number;
  portalUser: string | null;
  portalPhone: string | null;
  lines: { id: number; productId: number; code: string; name: string; kind: 'sale' | 'promo'; vatRate: number; qty: number; unitPrice: number; shipped: number; remaining: number; onHand: number }[];
  dispatches: { id: number; no: string; date: string; cancelled: boolean; invoiceId: number | null; invoiceNo: string | null; qty: number }[];
}
export interface OrderInput {
  customerId: number;
  date: string;
  channel: Channel;
  requestedDate: string | null;
  customerRef: string | null;
  note: string | null;
  lines: { id?: number; productId: number; qty: number; unitPrice?: number | null }[];
}
export interface ImportPreview {
  format: 'long' | 'wide';
  orders: { customerId: number; customerName: string; lines: { productId: number; code: string; name: string; qty: number; unitPrice: number | null }[]; total: number }[];
  errors: { row: number | null; message: string }[];
  rows: number;
}

export interface DispatchSummary {
  id: number;
  no: string;
  date: string;
  cancelled: boolean;
  orderId: number | null;
  orderNo: string | null;
  invoiceId: number | null;
  invoiceNo: string | null;
  customerName: string;
  chainName: string | null;
  billToId: number;
  billToName: string;
  carrier: string | null;
  trackingNo: string | null;
  qty: number;
  promoQty: number;
  total: number;
}
export interface DispatchDetail {
  id: number;
  no: string;
  date: string;
  cancelled: boolean;
  /** Konsinye satış (mağazadaki konsinye stoktan) */
  consign?: boolean;
  carrier: string | null;
  trackingNo: string | null;
  note: string | null;
  orderId: number | null;
  orderNo: string | null;
  customerRef: string | null;
  invoiceId: number | null;
  invoiceNo: string | null;
  customerId: number;
  customerName: string;
  customerLegalName: string | null;
  customerAddress: string | null;
  customerCity: string | null;
  customerPhone: string | null;
  customerContact: string | null;
  chainName: string | null;
  billToId: number;
  billToName: string;
  billToLegalName: string | null;
  billToTaxId: string | null;
  billToTaxOffice: string | null;
  billToAddress: string | null;
  billToCity: string | null;
  total: number;
  lines: { id: number; productId: number; code: string; name: string; unit: string; vatRate: number; qty: number; unitPrice: number; isPromo: boolean; orderLineId: number | null; unitCost: number | null }[];
}
export interface DispatchInput {
  date: string;
  customerId: number;
  orderId: number | null;
  carrier: string | null;
  trackingNo: string | null;
  note: string | null;
  lines: { productId: number; qty: number; orderLineId?: number | null; unitPrice?: number | null }[];
  /** Konsinye satış: mağazadaki konsinye stoktan düşer */
  consign?: boolean;
}

export type InvoiceStatus = 'open' | 'partial' | 'paid' | 'cancelled';
export interface InvoiceSummary {
  id: number;
  no: string;
  date: string;
  dueDate: string;
  subtotal: number;
  vatTotal: number;
  total: number;
  cancelled: boolean;
  eInvoiceNo: string | null;
  customerId: number;
  customerName: string;
  customerKind: CustomerKind;
  dispatchCount: number;
  paid: number;
  remaining: number;
  status: InvoiceStatus;
  daysOverdue: number;
}
export interface InvoiceDetail extends Omit<InvoiceSummary, 'customerKind' | 'dispatchCount'> {
  legalName: string | null;
  taxId: string | null;
  taxOffice: string | null;
  address: string | null;
  city: string | null;
  note: string | null;
  lines: { id: number; productId: number | null; description: string; qty: number; unitPrice: number; vatRate: number; net: number; vat: number; total: number }[];
  dispatches: { id: number; no: string; date: string; customerName: string }[];
}
export interface PendingInvoice {
  customerId: number;
  name: string;
  kind: CustomerKind;
  dispatchCount: number;
  oldest: string;
  net: number;
}

export type PayMethod = 'havale' | 'nakit' | 'kart' | 'cek' | 'diger';
export const PAY_METHOD: Record<PayMethod, string> = { havale: 'Havale / EFT', nakit: 'Nakit', kart: 'Kredi kartı', cek: 'Çek', diger: 'Diğer' };
export interface Payment {
  id: number;
  date: string;
  amount: number;
  method: PayMethod;
  reference: string | null;
  note: string | null;
  customerId: number;
  customerName: string;
}
export interface Statement {
  customer: { id: number; name: string; balance: number };
  opening: number;
  rows: StatementRow[];
}
export interface StatementRow {
  date: string;
  kind: 'opening' | 'invoice' | 'payment' | 'einvoice' | 'adjust';
  ref: string;
  description: string | null;
  debit: number;
  credit: number;
  refId: number | null;
  balance: number;
}
export interface SupplierStatement {
  supplier: { id: number; name: string; taxId: string | null; balance: number };
  opening: number;
  rows: StatementRow[];
}
export interface SupplierBalance {
  id: number;
  name: string;
  kind: Supplier['kind'];
  costType: Supplier['costType'];
  taxId: string | null;
  balance: number;
  invoiceCount: number;
}
export interface EInvoice {
  id: number;
  uuid: string;
  direction: 'in' | 'out';
  no: string;
  date: string;
  type: string | null;
  profile: string | null;
  partyTaxId: string | null;
  partyName: string | null;
  currency: string;
  subtotal: number;
  vatTotal: number;
  total: number;
  status: string | null;
  cancelled: boolean;
  customerId: number | null;
  supplierId: number | null;
  invoiceId: number | null;
  invoiceNo: string | null;
  accountName: string | null;
  source: 'edm' | 'manual';
  saleKind: 'kdvli' | 'faturali' | null;
  note: string | null;
  costType: Supplier['costType'] | null;
}
export interface ManualEntryInput {
  direction: 'in' | 'out';
  date: string;
  no?: string | null;
  customerId?: number | null;
  supplierId?: number | null;
  type: 'SATIS' | 'IADE';
  saleKind?: 'kdvli' | 'faturali' | null;
  subtotal: number;
  vatTotal: number;
  note?: string | null;
}
export interface EdmSyncResult {
  in: number;
  out: number;
  new: number;
  updated: number;
  newCustomers: number;
  newSuppliers: number;
  matched: number;
  errors: string[];
}
export interface EdmStatus {
  configured: boolean;
  user: boolean;
  password: boolean;
  last: (EdmSyncResult & { at: string; from: string; to: string }) | null;
}
export interface PromoExpense {
  id: number;
  date: string;
  description: string;
  amount: number;
  customerId: number;
  customerName: string;
}

/** Genel bakış (panel): satışlar sevk tarihine göre */
export interface DashPoint {
  id: number;
  name: string;
  chainName: string | null;
}
export interface Dashboard {
  today: string;
  from: string;
  to: string;
  kpi: {
    revenue: { value: number; change: number | null };
    qty: { value: number; change: number | null };
    net: { value: number; margin: number | null };
    points: { value: number; new: number };
    brands: { value: number; new: number };
  };
  trend: { month: string; revenue: number; qty: number }[];
  target: { monthly: number; period: number; actual: number };
  actions: {
    silent: { days: number; items: (DashPoint & { lastOrder: string })[] };
    newPoints: (DashPoint & { first: string })[];
    runningOut: { days: number; items: DashStock[] };
    dueThisWeek: { id: number; name: string; amount: number; dueDate: string }[];
  };
  topBranch: (DashPoint & { qty: number; total: number; orders: number }) | null;
  repeat: { buyers: number; repeaters: number; rate: number | null };
  perPointMonthly: number | null;
  topProducts: { id: number; code: string; name: string; category: string | null; image: string | null; qty: number; revenue: number }[];
  brands: { id: number | null; name: string; kind: string; points: number; qty: number; revenue: number; net: number }[];
  stock: DashStock[];
}
export interface DashStock {
  id: number;
  code: string;
  name: string;
  image: string | null;
  onHand: number;
  sold90: number;
  daysLeft: number | null;
}
export interface Receivable {
  id: number;
  name: string;
  kind: CustomerKind;
  balance: number;
  current: number;
  d30: number;
  d60: number;
  d90: number;
  older: number;
  other: number;
  overdue: number;
}
export interface SalesReport {
  from: string;
  to: string;
  group: 'customer' | 'chain' | 'product' | 'month';
  rows: { id: number; label: string; qty: number; revenue: number; cogs: number; gross: number; dispatches: number }[];
}
export interface ProfitRow {
  id: number;
  name: string;
  revenue: number;
  cogs: number;
  promo: number;
  qty: number;
  gross: number;
  net: number;
  margin: number | null;
}
export interface ProfitReport {
  from: string;
  to: string;
  rows: (ProfitRow & { kind: CustomerKind; branches: ProfitRow[] })[];
}
export interface StockRow {
  id: number;
  code: string;
  name: string;
  kind: 'sale' | 'promo';
  category: string | null;
  minQty: number | null;
  avgCost: number | null;
  onHand: number;
  onOrder: number;
  sold90: number;
}
export interface StockMove {
  id: number;
  date: string;
  qty: number;
  kind: 'lot' | 'dispatch' | 'adjust';
  unitCost: number | null;
  note: string | null;
  lotNo: string | null;
  lotId: number | null;
  supplierName: string | null;
  dispatchNo: string | null;
  dispatchId: number | null;
  customerName: string | null;
  isPromo: boolean | null;
  balance: number;
  createdAt: string;
  userName: string | null;
}
export interface AssortRow {
  model: string;
  row: string;
  /** Tam asorti sayısı (ana depo) */
  packs: number;
  /** ör. "1S-2M-2L-1XL" */
  ratio: string;
  cells: { size: string; ratio: number; stock: number; leftover: number }[];
  leftover: number;
  broken: boolean;
}
export type TransferType = 'consign_out' | 'consign_return' | 'abroad_out' | 'abroad_return' | 'cash_sale' | 'gift';
export const TRANSFER_LABEL: Record<TransferType, string> = {
  consign_out: 'Konsinyeye verildi',
  consign_return: 'Konsinyeden iade',
  abroad_out: 'Yurt dışı depoya gönderildi',
  abroad_return: 'Yurt dışı depodan geri',
  cash_sale: 'Elden satış (faturasız)',
  gift: 'Hediye',
};
export type CashPayMethod = 'cash' | 'transfer' | 'card';
export const PAY_LABEL: Record<CashPayMethod, string> = { cash: 'Nakit', transfer: 'Havale / EFT', card: 'Kart' };
export interface LocationRow {
  location: 'consign' | 'abroad';
  customerId: number | null;
  customerName: string | null;
  productId: number;
  code: string;
  name: string;
  model: string | null;
  variant: string | null;
  listPrice: number | null;
  avgCost: number | null;
  qty: number;
}
export interface TransferRow {
  id: number;
  date: string;
  type: TransferType;
  customerId: number | null;
  customerName: string | null;
  note: string | null;
  createdAt: string;
  userName: string | null;
  qty: number;
  /** Elden satışta alınan tutar (kuruş) */
  amount: number | null;
  /** Alıcı / hediye edilen */
  party: string | null;
  payMethod: CashPayMethod | null;
  /** Elden satış ve hediyede çıkan malın maliyeti (kuruş) */
  cost: number | null;
}
type LocAgg = { qty: number; cost: number; list: number };
export interface TextileDash {
  today: string;
  totals: { main: LocAgg; consign: LocAgg; abroad: LocAgg };
  models: { model: string; main: LocAgg; consign: LocAgg; abroad: LocAgg }[];
  stores: ({ id: number; name: string } & LocAgg)[];
  monthly: { month: string; revenue: number; qty: number; consignRevenue: number; cashRevenue: number; cashQty: number; giftQty: number; giftCost: number; net: number }[];
  assortBroken: AssortRow[];
  assortOk: number;
}
export interface StockLogRow {
  id: number;
  date: string;
  qty: number;
  note: string | null;
  createdAt: string;
  code: string;
  variant: string | null;
  userName: string | null;
}
export interface User {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'staff';
  active?: boolean;
}
export type Settings = Record<
  'companyName' | 'companyLegalName' | 'companyTaxId' | 'companyTaxOffice' | 'companyAddress' | 'companyPhone' | 'companyEmail' | 'companyIban' | 'invoiceNote',
  string
>;

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && !url.startsWith('/api/login')) window.dispatchEvent(new Event('rozet:unauthorized'));
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new ApiError(data?.error ?? `Hata (${r.status})`, r.status);
  return data as T;
}
const qs = (o: Record<string, string | number | null | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v != null && v !== '');
  return p.length ? '?' + p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&') : '';
};

/** Sipariş süzgecinin sorgu metni (liste, toplam, Excel ve PDF sayfası aynı süzgeci kullanır) */
export const orderQs = (o: OrderListQuery) => qs({ ...o, portal: o.portal ? 1 : null, all: o.all ? 1 : null });

export const api = {
  session: () => req<{ user: User | null }>('GET', '/api/session'),
  login: (email: string, password: string) => req<{ user: User }>('POST', '/api/login', { email, password }),
  logout: () => req('POST', '/api/logout'),
  changePassword: (current: string, next: string) => req('POST', '/api/me/password', { current, next }),
  users: () => req<User[]>('GET', '/api/users'),
  saveUser: (id: number | null, b: { name: string; email: string; role: User['role']; active: boolean; password?: string }) =>
    req(id ? 'PUT' : 'POST', id ? `/api/users/${id}` : '/api/users', b),
  settings: () => req<Settings>('GET', '/api/settings'),
  saveSettings: (b: Partial<Settings>) => req('PUT', '/api/settings', b),
  dashboard: (o: { from?: string; to?: string } = {}) => req<Dashboard>('GET', `/api/dashboard${qs(o)}`),
  setDashboardTarget: (monthly: number) => req('PUT', '/api/dashboard/target', { monthly }),

  customers: (o: { q?: string; all?: boolean } = {}) => req<Customer[]>('GET', `/api/customers${qs({ q: o.q, all: o.all ? '1' : null })}`),
  customer: (id: number) => req<Customer & { branches: Customer[] }>('GET', `/api/customers/${id}`),
  saveCustomer: (id: number | null, b: CustomerInput) => req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/customers/${id}` : '/api/customers', b),
  deleteCustomer: (id: number) => req('DELETE', `/api/customers/${id}`),
  customerTypes: () => req<CustomerType[]>('GET', '/api/customer-types'),
  fx: () => req<FxState>('GET', '/api/fx'),
  fxSync: () => req<{ fetched: number; stored: number }>('POST', '/api/fx/sync'),
  setCurrencies: (codes: string[]) => req<{ currencies: string[] }>('PUT', '/api/fx/currencies', { codes }),
  saveCustomerType: (id: number | null, b: { name: string; active: boolean; sort?: number }) =>
    req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/customer-types/${id}` : '/api/customer-types', b),
  deleteCustomerType: (id: number) => req('DELETE', `/api/customer-types/${id}`),
  catalog: (customerId: number) => req<CatalogItem[]>('GET', `/api/customers/${customerId}/catalog`),
  prices: (customerId: number) => req<{ productId: number; code: string; name: string; listPrice: number | null; price: number }[]>('GET', `/api/customers/${customerId}/prices`),
  setPrice: (customerId: number, productId: number, price: number | null) => req('PUT', `/api/customers/${customerId}/prices/${productId}`, { price }),
  statement: (customerId: number, o: { from?: string; to?: string } = {}) => req<Statement>('GET', `/api/customers/${customerId}/statement${qs(o)}`),

  products: (o: { q?: string; all?: boolean; kind?: 'sale' | 'promo' } = {}) => req<Product[]>('GET', `/api/products${qs({ q: o.q, all: o.all ? '1' : null, kind: o.kind })}`),
  setSellable: (id: number, sellable: boolean) => req<{ ok: boolean }>('POST', `/api/products/${id}/sellable`, { sellable }),
  saveProduct: (id: number | null, b: ProductInput) => req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/products/${id}` : '/api/products', b),
  deleteProduct: (id: number) => req('DELETE', `/api/products/${id}`),
  productMoves: (id: number) => req<StockMove[]>('GET', `/api/products/${id}/moves`),
  adjustStock: (id: number, b: { date: string; counted?: number; qty?: number; unitCost?: number | null; note?: string | null }) =>
    req<{ delta: number }>('POST', `/api/products/${id}/adjust`, b),
  deleteMove: (id: number) => req('DELETE', `/api/stock-moves/${id}`),

  suppliers: () => req<Supplier[]>('GET', '/api/suppliers'),
  supplierBalances: () => req<SupplierBalance[]>('GET', '/api/suppliers/balances'),
  supplierStatement: (id: number, o: { from?: string; to?: string } = {}) => req<SupplierStatement>('GET', `/api/suppliers/${id}/statement${qs(o)}`),
  addSupplierPayment: (b: { supplierId: number; date: string; amount: number; method: PayMethod; reference?: string | null; note?: string | null }) => req<{ id: number }>('POST', '/api/supplier-payments', b),
  deleteSupplierPayment: (id: number) => req('DELETE', `/api/supplier-payments/${id}`),
  paySuppliersBulk: (b: { supplierIds: number[]; method: 'havale' | 'kart'; date: string; note?: string | null }) =>
    req<{ paid: { supplierId: number; name: string; amount: number; paymentId: number }[]; skipped: { supplierId: number; name: string; balance: number }[]; total: number }>(
      'POST', '/api/supplier-payments/bulk', b),
  addAdjustment: (b: { customerId?: number; supplierId?: number; date: string; targetBalance?: number; amount?: number; note?: string | null }) =>
    req<{ id?: number; amount: number }>('POST', '/api/adjustments', b),
  deleteAdjustment: (id: number) => req('DELETE', `/api/adjustments/${id}`),
  eInvoices: (o: { direction?: 'in' | 'out'; from?: string; to?: string; q?: string } = {}) => req<EInvoice[]>('GET', `/api/e-invoices${qs(o)}`),
  edmStatus: () => req<EdmStatus>('GET', '/api/edm/status'),
  saveManualEntry: (id: number | null, b: ManualEntryInput) => req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/e-invoices/${id}` : '/api/e-invoices', b),
  deleteManualEntry: (id: number) => req('DELETE', `/api/e-invoices/${id}`),
  edmDiag: () => req<Record<string, unknown>>('GET', '/api/edm/diag'),
  edmSync: (from: string, to: string) => req<EdmSyncResult>('POST', '/api/edm/sync', { from, to }),
  saveSupplier: (id: number | null, b: Omit<Supplier, 'id' | 'lotCount'>) => req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/suppliers/${id}` : '/api/suppliers', b),
  lots: () => req<LotSummary[]>('GET', '/api/lots'),
  lot: (id: number) => req<LotDetail>('GET', `/api/lots/${id}`),
  models: () => req<ModelSummary[]>('GET', '/api/models'),
  modelRecipe: (model: string) => req<ModelRecipe>('GET', `/api/models/recipe${qs({ model })}`),
  modelTemplate: () => req<CostItem[]>('GET', '/api/models/template'),
  saveRecipe: (model: string, items: CostItem[], batchQty = 1) => req<ModelRecipe>('PUT', '/api/models/recipe', { model, items, batchQty }),
  saveModelPrices: (model: string, items: { id: number; listPrice: number | null; retailPrice: number | null; retailCurrency: string | null; exportPrice: number | null; exportCurrency: string | null }[]) =>
    req<ModelRecipe>('PUT', '/api/models/prices', { model, items }),
  saveModelStock: (model: string, date: string, items: { id: number; counted: number }[], note?: string | null) =>
    req<{ changed: { code: string; from: number; to: number }[]; recipe: ModelRecipe }>('PUT', '/api/models/stock', { model, date, items, note }),
  saveAssort: (model: string, items: { rowKey: string; size: string; ratio: number }[]) => req<ModelRecipe>('PUT', '/api/models/assort', { model, items }),
  locations: () => req<LocationRow[]>('GET', '/api/locations'),
  transfers: () => req<TransferRow[]>('GET', '/api/transfers'),
  createTransfer: (b: {
    type: TransferType; date: string; customerId?: number | null; note?: string | null; lines: { productId: number; qty: number }[];
    amount?: number | null; party?: string | null; payMethod?: CashPayMethod | null;
  }) =>
    req<{ id: number }>('POST', '/api/transfers', b),
  deleteTransfer: (id: number) => req('DELETE', `/api/transfers/${id}`),
  textileDashboard: () => req<TextileDash>('GET', '/api/dashboard/textile'),
  modelStockLog: (model: string) => req<StockLogRow[]>('GET', `/api/models/stock-log${qs({ model })}`),
  renameModel: (from: string, to: string) => req('POST', '/api/models/rename', { from, to }),
  createVariants: (b: {
    model: string; codePrefix: string; colors: string[]; sizes: string[]; category?: string | null; listPrice?: number | null;
    exportPrice?: number | null; exportCurrency?: string | null; source?: Product['source']; vatRate?: number;
    gender?: Gender | null; retailPrice?: number | null; retailCurrency?: string | null;
  }) => req<{ created: string[]; skipped: string[] }>('POST', '/api/models/variants', b),
  fxRate: (currency: string, date?: string) => req<{ rate: number | null; date: string | null }>('GET', `/api/fx/rate${qs({ currency, date })}`),
  saveLot: (id: number | null, b: LotInput) => req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/lots/${id}` : '/api/lots', b),
  receiveLot: (id: number, date: string) => req('POST', `/api/lots/${id}/receive`, { date }),
  unreceiveLot: (id: number) => req('POST', `/api/lots/${id}/unreceive`, {}),
  deleteLot: (id: number) => req('DELETE', `/api/lots/${id}`),

  orders: (o: OrderListQuery = {}) => req<OrderSummary[]>('GET', `/api/orders${orderQs(o)}`),
  ordersExcelUrl: (o: OrderListQuery = {}) => `/api/orders/export.xlsx${orderQs(o)}`,
  orderSummary: (o: OrderListQuery = {}) => req<{ count: number; qty: number; total: number }>('GET', `/api/orders/summary${orderQs(o)}`),
  deliverOrders: (ids: number[]) => req<{ count: number; orders: string[] }>('POST', '/api/orders/deliver', { ids }),
  undeliverOrder: (id: number) => req('POST', `/api/orders/${id}/undeliver`, {}),
  incomingOrders: () => req<{ count: number }>('GET', '/api/orders/incoming'),
  portalUsers: () => req<PortalUser[]>('GET', '/api/portal-users'),
  savePortalUser: (id: number | null, b: PortalUserInput) => req<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/portal-users/${id}` : '/api/portal-users', b),
  deletePortalUser: (id: number) => req<{ ok: boolean; deactivated?: boolean }>('DELETE', `/api/portal-users/${id}`),
  order: (id: number) => req<OrderDetail>('GET', `/api/orders/${id}`),
  createOrder: (b: OrderInput) => req<{ id: number; no: string }>('POST', '/api/orders', b),
  updateOrder: (id: number, b: Omit<OrderInput, 'customerId'>) => req('PUT', `/api/orders/${id}`, b),
  closeOrder: (id: number, cancelled: boolean) => req('POST', `/api/orders/${id}/close`, { cancelled }),
  deleteOrder: (id: number) => req('DELETE', `/api/orders/${id}`),
  importPreview: (b: { data: string; chainId?: number | null; customerId?: number | null }) => req<ImportPreview>('POST', '/api/orders/import/preview', b),
  importOrders: (b: { data: string; chainId?: number | null; customerId?: number | null; date: string; requestedDate?: string | null; note?: string | null }) =>
    req<{ batch: string; orders: { id: number; no: string }[] }>('POST', '/api/orders/import', b),
  templateUrl: (chainId?: number | null) => `/api/orders/template${qs({ chainId })}`,

  dispatches: (o: { invoiced?: '0' | '1'; billToId?: number; from?: string; to?: string; q?: string } = {}) => req<DispatchSummary[]>('GET', `/api/dispatches${qs(o)}`),
  dispatch: (id: number) => req<DispatchDetail>('GET', `/api/dispatches/${id}`),
  createDispatch: (b: DispatchInput) => req<{ id: number; no: string }>('POST', '/api/dispatches', b),
  cancelDispatch: (id: number) => req('POST', `/api/dispatches/${id}/cancel`, {}),
  updateShipping: (id: number, b: { carrier: string | null; trackingNo: string | null; note: string | null }) => req('PUT', `/api/dispatches/${id}/shipping`, b),

  pendingInvoices: () => req<PendingInvoice[]>('GET', '/api/invoices/pending'),
  invoices: (o: { customerId?: number; status?: 'open' | 'overdue' | 'all'; from?: string; to?: string } = {}) => req<InvoiceSummary[]>('GET', `/api/invoices${qs(o)}`),
  invoice: (id: number) => req<InvoiceDetail>('GET', `/api/invoices/${id}`),
  createInvoice: (b: { customerId: number; date: string; dispatchIds: number[]; note?: string | null }) => req<{ id: number; no: string; total: number }>('POST', '/api/invoices', b),
  cancelInvoice: (id: number) => req('POST', `/api/invoices/${id}/cancel`, {}),
  updateInvoice: (id: number, b: { eInvoiceNo: string | null; note: string | null; dueDate?: string }) => req('PUT', `/api/invoices/${id}`, b),

  payments: (o: { customerId?: number; from?: string; to?: string } = {}) => req<Payment[]>('GET', `/api/payments${qs(o)}`),
  createPayment: (b: { customerId: number; date: string; amount: number; method: PayMethod; reference: string | null; note: string | null }) => req('POST', '/api/payments', b),
  deletePayment: (id: number) => req('DELETE', `/api/payments/${id}`),
  promoExpenses: (customerId?: number) => req<PromoExpense[]>('GET', `/api/promo-expenses${qs({ customerId })}`),
  createPromoExpense: (b: { customerId: number; date: string; description: string; amount: number }) => req('POST', '/api/promo-expenses', b),
  deletePromoExpense: (id: number) => req('DELETE', `/api/promo-expenses/${id}`),

  salesReport: (o: { from: string; to: string; group: SalesReport['group'] }) => req<SalesReport>('GET', `/api/reports/sales${qs(o)}`),
  profitReport: (o: { from: string; to: string }) => req<ProfitReport>('GET', `/api/reports/profitability${qs(o)}`),
  stockReport: () => req<StockRow[]>('GET', '/api/reports/stock'),
  receivables: () => req<Receivable[]>('GET', '/api/reports/receivables'),
};

export const KIND_LABEL: Record<CustomerKind, string> = { chain: 'Zincir', branch: 'Şube', single: 'Tek şube' };
export const CHANNEL_LABEL: Record<Channel, string> = { panel: 'Panel', phone: 'Telefon', whatsapp: 'WhatsApp', email: 'E-posta', excel: 'Excel', portal: 'Portal' };
export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  open: { label: 'Açık', tone: 'brand' },
  partial: { label: 'Kısmi sevk', tone: 'warn' },
  shipped: { label: 'Sevk edildi', tone: 'ok' },
  delivered: { label: 'Teslim edildi', tone: 'ok' },
  closed: { label: 'Kapandı', tone: 'muted' },
  cancelled: { label: 'İptal', tone: 'muted' },
};
export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: Tone }> = {
  open: { label: 'Ödenmedi', tone: 'warn' },
  partial: { label: 'Kısmi ödendi', tone: 'warn' },
  paid: { label: 'Ödendi', tone: 'ok' },
  cancelled: { label: 'İptal', tone: 'muted' },
};
export const COST_LABEL: Record<CostType, string> = {
  fabric: 'Kumaş',
  logo: 'Logo (nakış / baskı)',
  ribbon: 'Şerit',
  labor: 'İşçilik (kesim, dikim, düğme)',
  packaging: 'Ambalaj / etiket',
  export: 'İhracat masrafı',
  storage: 'Depo',
  freight: 'Navlun',
  customs_duty: 'Gümrük vergisi',
  import_vat: 'İthalat KDV (maliyete girmez)',
  broker: 'Gümrük müşaviri / broker',
  cargo: 'Kargo',
  other: 'Diğer',
};
export const SUPPLIER_KIND: Record<Supplier['kind'], string> = {
  china: 'Çin tedarikçi', temu: 'Temu / online', broker: 'Gümrük müşaviri', local: 'Yerel', workshop: 'Fason atölye', material: 'Malzeme (kumaş, logo…)', other: 'Diğer',
};
export type Gender = 'women' | 'men' | 'unisex' | 'kids';
export const GENDER_LABEL: Record<Gender, string> = { women: 'Kadın', men: 'Erkek', unisex: 'Unisex', kids: 'Çocuk' };
/** Varyant kodundaki cinsiyet harfi (sunucudaki ile aynı) */
export const GENDER_CODE: Record<Gender, string> = { women: 'K', men: 'E', unisex: 'U', kids: 'C' };
export const SOURCE_LABEL: Record<Product['source'], string> = { import: 'İthal', fason: 'Fason üretim', local: 'Yerel alım' };
export const STAGE_LABEL: Record<CostStage, string> = { production: 'Üretim (atölye çıkışı)', delivery: 'Teslim (depoya giriş)', export: 'İhracat (yurt dışı teslim)' };
/** Maliyet kartı kalem türleri (aşamasıyla) */
export const RECIPE_TYPES: { type: CostType; stage: CostStage }[] = [
  { type: 'fabric', stage: 'production' }, { type: 'logo', stage: 'production' }, { type: 'ribbon', stage: 'production' },
  { type: 'labor', stage: 'production' }, { type: 'packaging', stage: 'production' }, { type: 'cargo', stage: 'delivery' },
  { type: 'export', stage: 'export' }, { type: 'freight', stage: 'export' }, { type: 'storage', stage: 'export' }, { type: 'other', stage: 'production' },
];
export const COST_TYPE_LABEL: Record<Supplier['costType'], string> = { direct: 'Direkt maliyet', invoice: 'Fatura amaçlı' };
export const SALE_KIND_LABEL: Record<'kdvli' | 'faturali', string> = { kdvli: "KDV'li", faturali: 'Faturalı' };
export const LOT_KIND: Record<LotDetail['kind'], string> = { import: 'Çin ithalatı', temu: 'Temu / bavul', local: 'Yerel alım', fason: 'Fason üretim' };
export type Tone = 'brand' | 'ok' | 'warn' | 'bad' | 'muted';
