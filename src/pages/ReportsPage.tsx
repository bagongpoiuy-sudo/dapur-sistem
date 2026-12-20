import { useState, useEffect, useCallback } from 'react';
import { BarChart3, Printer, Loader2, Calendar, TrendingUp, ShoppingBag, ChevronLeft, ChevronRight, History, Search, Pencil, Save, X, Plus, Trash2 } from 'lucide-react';
import { supabase, CashierReceipt, ReceiptItem, MenuItem, Kitchen, OrderType, KITCHEN_LABELS, KITCHEN_COLORS, formatCurrency, generateReceiptNumber, getDiscountedPrice, normalizeKitchen } from '../lib/supabase';
import { printReceipt } from '../lib/receiptPrinter';

type ReportType = 'daily' | 'weekly';
type ManualReceiptReason = '' | 'power_outage' | 'group' | 'other';

interface ProductSummary {
  name: string;
  kitchen: Kitchen;
  quantity: number;
  revenue: number;
}

interface ReceiptEditor {
  id: string;
  orderType: OrderType;
  tableNumber: string;
  customerName: string;
  waiterName: string;
  items: ReceiptItem[];
}

interface ManualReceiptDraft {
  paidAt: string;
  orderType: OrderType;
  tableNumber: string;
  customerName: string;
  waiterName: string;
  reason: ManualReceiptReason;
  paymentMethod: 'cash' | 'qris' | 'transfer';
  amountPaid: string;
  items: ManualReceiptItem[];
}

interface ManualReceiptItem extends ReceiptItem {
  menuItemId: string;
  menuSearch: string;
  menuOpen: boolean;
  menuActiveIndex: number | null;
}

function toLocalDateTimeValue(date: Date): string {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

function toLocalDateValue(date: Date): string {
  return toLocalDateTimeValue(date).slice(0, 10);
}

function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function getHistoryRange(period: ReportType, offset: number): { start: Date; end: Date; label: string } {
  const start = new Date();
  if (period === 'daily') {
    start.setDate(start.getDate() - offset);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    end.setMilliseconds(end.getMilliseconds() - 1);
    return {
      start,
      end,
      label: start.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    };
  }

  start.setDate(start.getDate() - start.getDay() - offset * 7);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  end.setMilliseconds(end.getMilliseconds() - 1);
  return {
    start,
    end,
    label: `${start.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} - ${end.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`,
  };
}

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<'reports' | 'history'>('reports');
  const [reportType, setReportType] = useState<ReportType>('daily');
  const [reportDate, setReportDate] = useState(() => toLocalDateValue(new Date()));
  const [receipts, setReceipts] = useState<CashierReceipt[]>([]);
  const [loading, setLoading] = useState(false);
  const [historyReceipts, setHistoryReceipts] = useState<CashierReceipt[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPage, setHistoryPage] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPeriod, setHistoryPeriod] = useState<ReportType>('daily');
  const [historyOffset, setHistoryOffset] = useState(0);
  const [receiptEditor, setReceiptEditor] = useState<ReceiptEditor | null>(null);
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [manualReceipt, setManualReceipt] = useState<ManualReceiptDraft | null>(null);
  const [savingManualReceipt, setSavingManualReceipt] = useState(false);
  const [manualMenuItems, setManualMenuItems] = useState<MenuItem[]>([]);
  const [loadingManualMenu, setLoadingManualMenu] = useState(false);
  const [manualMenuError, setManualMenuError] = useState('');
  const historyPageSize = 50;

  const today = new Date();
  const todayDateValue = toLocalDateValue(today);

  function getDateRange(): { start: Date; end: Date; label: string } {
    const selectedDate = parseLocalDate(reportDate);
    selectedDate.setHours(0, 0, 0, 0);
    if (reportType === 'daily') {
      const end = new Date(selectedDate);
      end.setDate(end.getDate() + 1);
      end.setMilliseconds(end.getMilliseconds() - 1);
      return {
        start: selectedDate,
        end,
        label: selectedDate.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      };
    }

    selectedDate.setDate(selectedDate.getDate() - selectedDate.getDay());
    const end = new Date(selectedDate);
    end.setDate(end.getDate() + 7);
    end.setMilliseconds(end.getMilliseconds() - 1);
    return {
      start: selectedDate,
      end,
      label: `${selectedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} - ${end.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    };
  }

  const { start, end, label } = getDateRange();
  const selectedWeekStart = parseLocalDate(reportDate);
  selectedWeekStart.setDate(selectedWeekStart.getDate() - selectedWeekStart.getDay());
  const currentWeekStart = parseLocalDate(todayDateValue);
  currentWeekStart.setDate(currentWeekStart.getDate() - currentWeekStart.getDay());
  const nextReportDisabled = reportType === 'daily'
    ? reportDate >= todayDateValue
    : selectedWeekStart.getTime() >= currentWeekStart.getTime();

  function shiftReportDate(direction: -1 | 1) {
    const nextDate = parseLocalDate(reportDate);
    nextDate.setDate(nextDate.getDate() + direction * (reportType === 'daily' ? 1 : 7));
    const todayStart = parseLocalDate(todayDateValue);
    if (nextDate > todayStart) nextDate.setTime(todayStart.getTime());
    setReportDate(toLocalDateValue(nextDate));
  }

  const fetchReceipts = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('cashier_receipts')
      .select('*')
      .gte('paid_at', start.toISOString())
      .lte('paid_at', end.toISOString())
      .order('paid_at', { ascending: true });
    setReceipts(data || []);
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start.toISOString(), end.toISOString()]);

  useEffect(() => {
    fetchReceipts();
  }, [fetchReceipts]);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    const { start: historyStart, end: historyEnd } = getHistoryRange(historyPeriod, historyOffset);
    const from = historyPage * historyPageSize;
    const { data, count, error } = await supabase
      .from('cashier_receipts')
      .select('*', { count: 'exact' })
      .gte('paid_at', historyStart.toISOString())
      .lte('paid_at', historyEnd.toISOString())
      .order('paid_at', { ascending: false })
      .range(from, from + historyPageSize - 1);
    if (error) {
      alert(`Gagal memuat riwayat pesanan: ${error.message}`);
    } else {
      setHistoryReceipts(data || []);
      setHistoryCount(count || 0);
    }
    setHistoryLoading(false);
  }, [historyPage, historyPeriod, historyOffset]);

  useEffect(() => {
    if (activeTab === 'history') void fetchHistory();
  }, [activeTab, fetchHistory]);

  function beginReceiptCorrection(receipt: CashierReceipt) {
    setReceiptEditor({
      id: receipt.id,
      orderType: receipt.order_type,
      tableNumber: receipt.table_number,
      customerName: receipt.customer_name || '',
      waiterName: receipt.waiter_name,
      items: (receipt.items_snapshot || []).map(item => ({ ...item })),
    });
  }

  async function saveReceiptCorrection() {
    if (!receiptEditor) return;
    const items = receiptEditor.items.map(item => ({
      ...item,
      name: item.name.trim(),
      subtotal: item.price * item.quantity,
    }));
    if ((receiptEditor.orderType === 'dine_in' && !receiptEditor.tableNumber.trim()) || !receiptEditor.waiterName.trim()) {
      alert('Nomor meja untuk makan di tempat dan nama pelayan harus diisi.');
      return;
    }
    if (items.length === 0 || items.some(item =>
      !item.name || !Number.isFinite(item.price) || item.price < 0 ||
      !Number.isInteger(item.quantity) || item.quantity < 1
    )) {
      alert('Periksa item nota. Nama harus diisi, harga tidak boleh negatif, dan jumlah minimal satu.');
      return;
    }

    setSavingReceipt(true);
    const { error } = await supabase.from('cashier_receipts').update({
      table_number: receiptEditor.orderType === 'takeaway' ? '' : receiptEditor.tableNumber.trim(),
      order_type: receiptEditor.orderType,
      customer_name: receiptEditor.customerName.trim(),
      waiter_name: receiptEditor.waiterName.trim(),
      items_snapshot: items,
      total_amount: items.reduce((total, item) => total + item.subtotal, 0),
    }).eq('id', receiptEditor.id);
    setSavingReceipt(false);
    if (error) {
      alert(`Gagal mengoreksi nota: ${error.message}`);
      return;
    }
    setReceiptEditor(null);
    await Promise.all([fetchHistory(), fetchReceipts()]);
  }

  useEffect(() => {
    if (!manualReceipt) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !savingManualReceipt) setManualReceipt(null);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [manualReceipt, savingManualReceipt]);

  async function beginManualReceipt() {
    setManualMenuError('');
    setManualReceipt({
      paidAt: toLocalDateTimeValue(new Date()),
      orderType: 'dine_in',
      tableNumber: '',
      customerName: '',
      waiterName: '',
      reason: '',
      paymentMethod: 'cash',
      amountPaid: '',
      items: [{
        menuItemId: '',
        menuSearch: '',
        menuOpen: false,
        menuActiveIndex: null,
        name: '',
        price: 0,
        quantity: 1,
        subtotal: 0,
        kitchen: 'cafe',
      }],
    });
    setLoadingManualMenu(true);
    const { data, error } = await supabase
      .from('menu_items')
      .select('*')
      .eq('is_available', true)
      .order('name');
    setLoadingManualMenu(false);
    if (error) {
      setManualMenuError(`Daftar menu gagal dimuat. Item tetap bisa diisi manual. ${error.message}`);
      setManualMenuItems([]);
      return;
    }
    setManualMenuItems((data || []).map((item: MenuItem) => ({
      ...item,
      category: normalizeKitchen(item.category),
    })));
  }

  function chooseManualMenuItem(index: number, menuItem: MenuItem) {
    setManualReceipt(prev => prev && ({
      ...prev,
      items: prev.items.map((item, itemIndex) => itemIndex === index ? {
        ...item,
        menuItemId: menuItem.id,
        menuSearch: menuItem.name,
        menuOpen: false,
        menuActiveIndex: null,
        name: menuItem.name,
        price: getDiscountedPrice(menuItem),
        kitchen: menuItem.category,
      } : item),
    }));
  }

  async function saveManualReceipt() {
    if (!manualReceipt) return;
    const items = manualReceipt.items.map(item => ({
      name: item.name.trim(),
      price: item.price,
      quantity: item.quantity,
      subtotal: item.price * item.quantity,
      kitchen: item.kitchen,
    }));
    const total = items.reduce((sum, item) => sum + item.subtotal, 0);
    const amountPaid = manualReceipt.paymentMethod === 'cash' && manualReceipt.amountPaid.trim()
      ? Number(manualReceipt.amountPaid)
      : total;
    const paidAt = new Date(manualReceipt.paidAt);

    if (!Number.isFinite(paidAt.getTime())) {
      alert('Tanggal dan jam transaksi harus diisi dengan benar.');
      return;
    }
    if (paidAt.getTime() > Date.now()) {
      alert('Tanggal nota tidak boleh melebihi waktu sekarang.');
      return;
    }
    if (manualReceipt.orderType === 'dine_in' && !manualReceipt.tableNumber.trim()) {
      alert('Nomor meja harus diisi untuk pesanan makan di tempat.');
      return;
    }
    if (!manualReceipt.waiterName.trim()) {
      alert('Nama pelayan harus diisi.');
      return;
    }
    if (items.length === 0 || items.some(item =>
      !item.name || !Number.isFinite(item.price) || item.price < 0 ||
      !Number.isInteger(item.quantity) || item.quantity < 1
    )) {
      alert('Periksa item nota. Nama harus diisi, harga tidak boleh negatif, dan jumlah minimal satu.');
      return;
    }
    if (manualReceipt.paymentMethod === 'cash' && (!Number.isFinite(amountPaid) || amountPaid < total)) {
      alert('Nominal pembayaran tunai tidak boleh kurang dari total nota.');
      return;
    }

    setSavingManualReceipt(true);
    const { error } = await supabase.from('cashier_receipts').insert({
      receipt_number: generateReceiptNumber(),
      table_number: manualReceipt.orderType === 'takeaway' ? '' : manualReceipt.tableNumber.trim(),
      order_type: manualReceipt.orderType,
      customer_name: manualReceipt.customerName.trim(),
      waiter_name: manualReceipt.waiterName.trim(),
      cashier_name: '',
      total_amount: total,
      amount_paid: amountPaid,
      payment_method: manualReceipt.paymentMethod,
      items_snapshot: items,
      paid_at: paidAt.toISOString(),
      is_manual: true,
      manual_reason: manualReceipt.reason || null,
    });
    setSavingManualReceipt(false);
    if (error) {
      alert(`Gagal menyimpan nota manual: ${error.message}`);
      return;
    }
    setManualReceipt(null);
    setReportDate(toLocalDateValue(paidAt));
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const transactionStart = new Date(paidAt);
    transactionStart.setHours(0, 0, 0, 0);
    const transactionDayOffset = Math.max(0, Math.round(
      (todayStart.getTime() - transactionStart.getTime()) / (24 * 60 * 60 * 1000),
    ));
    setHistoryPeriod('daily');
    setHistoryOffset(transactionDayOffset);
    setHistoryPage(0);
    await fetchReceipts();
  }

  const visibleHistory = historyReceipts.filter(receipt => {
    const query = historySearch.trim().toLocaleLowerCase();
    return !query || [
      receipt.receipt_number,
      receipt.order_type === 'takeaway' ? 'bawa pulang' : '',
      receipt.table_number,
      receipt.customer_name,
      receipt.waiter_name,
      receipt.is_manual ? 'nota manual' : '',
      receipt.manual_reason || '',
    ].some(value => value?.toLocaleLowerCase().includes(query));
  });

  // Aggregate
  const totalRevenue = receipts.reduce((s, r) => s + r.total_amount, 0);
  const totalOrders = receipts.length;

  const productMap: Record<string, ProductSummary> = {};
  receipts.forEach(r => {
    (r.items_snapshot || []).forEach(item => {
      const key = `${item.kitchen}__${item.name}`;
      if (!productMap[key]) productMap[key] = { name: item.name, kitchen: item.kitchen as Kitchen, quantity: 0, revenue: 0 };
      productMap[key].quantity += item.quantity;
      productMap[key].revenue += item.subtotal;
    });
  });

  const products = Object.values(productMap).sort((a, b) => b.revenue - a.revenue);
  const kitchens: Kitchen[] = ['cafe', 'pastry', 'prasmanan', 'restoran'];

  const kitchenStats = kitchens.map(k => ({
    kitchen: k,
    revenue: products.filter(p => p.kitchen === k).reduce((s, p) => s + p.revenue, 0),
    items: products.filter(p => p.kitchen === k),
  }));

  // Daily data for weekly view
  const dailyData: Record<string, number> = {};
  if (reportType === 'weekly') {
    receipts.forEach(r => {
      const d = new Date(r.paid_at).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric' });
      dailyData[d] = (dailyData[d] || 0) + r.total_amount;
    });
  }

  function printReport() {
    const html = `
<!DOCTYPE html><html><head><title>Laporan ${reportType === 'daily' ? 'Harian' : 'Mingguan'} - ${label}</title>
<style>
  body{font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:24px;font-size:13px;color:#333;}
  h1{font-size:20px;margin-bottom:4px;}
  h2{font-size:15px;margin:20px 0 8px;border-bottom:2px solid #eee;padding-bottom:6px;}
  h3{font-size:13px;margin:14px 0 6px;color:#666;}
  table{width:100%;border-collapse:collapse;margin-bottom:12px;}
  th{background:#f5f5f5;padding:8px 10px;text-align:left;font-weight:600;font-size:12px;}
  td{padding:7px 10px;border-bottom:1px solid #f0f0f0;}
  .summary{display:flex;gap:20px;margin-bottom:20px;}
  .stat{background:#f9f9f9;padding:12px 16px;border-radius:8px;flex:1;}
  .stat-val{font-size:18px;font-weight:bold;margin-top:4px;}
  .total-row{font-weight:bold;background:#f5f5f5;}
  .footer{margin-top:24px;text-align:center;font-size:11px;color:#999;}
  @media print{body{padding:10px;}}
</style></head><body>
<h1>Laporan ${reportType === 'daily' ? 'Harian' : 'Mingguan'}</h1>
<p>${label} | Dicetak: ${new Date().toLocaleString('id-ID')}</p>
<div class="summary">
  <div class="stat"><div>Total Transaksi</div><div class="stat-val">${totalOrders}</div></div>
  <div class="stat"><div>Total Pendapatan</div><div class="stat-val">${formatCurrency(totalRevenue)}</div></div>
</div>
${kitchenStats.filter(k => k.items.length).map(ks => `
<h2>${KITCHEN_LABELS[ks.kitchen]}</h2>
<table><thead><tr><th>Menu</th><th>Qty Terjual</th><th>Pendapatan</th></tr></thead>
<tbody>
${ks.items.map(p => `<tr><td>${p.name}</td><td>${p.quantity}</td><td>${formatCurrency(p.revenue)}</td></tr>`).join('')}
<tr class="total-row"><td>Total</td><td>${ks.items.reduce((s, p) => s + p.quantity, 0)}</td><td>${formatCurrency(ks.revenue)}</td></tr>
</tbody></table>
`).join('')}
${reportType === 'weekly' && Object.keys(dailyData).length ? `
<h2>Pendapatan Per Hari</h2>
<table><thead><tr><th>Hari</th><th>Pendapatan</th></tr></thead>
<tbody>
${Object.entries(dailyData).map(([d, v]) => `<tr><td>${d}</td><td>${formatCurrency(v)}</td></tr>`).join('')}
</tbody></table>
` : ''}
<div class="footer">RestoOrder - Laporan Otomatis</div>
</body></html>`;

    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); w.print(); }
  }

  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <BarChart3 size={24} className="text-violet-500" />
            Laporan
          </h1>
          <p className="text-gray-500 text-sm mt-1">Rekap penjualan harian & mingguan</p>
        </div>
        {activeTab === 'reports' && (
          <button
            onClick={printReport}
            className="flex items-center gap-2 px-4 py-2 bg-violet-500 hover:bg-violet-600 text-white font-semibold rounded-xl transition-colors text-sm"
          >
            <Printer size={15} />
            Cetak PDF
          </button>
        )}
      </div>

      <div className="mb-5 flex gap-2 border-b border-gray-200">
        <button
          onClick={() => setActiveTab('reports')}
          className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ${activeTab === 'reports' ? 'border-violet-500 text-violet-700' : 'border-transparent text-gray-500'}`}
        >
          <BarChart3 size={16} /> Laporan
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ${activeTab === 'history' ? 'border-violet-500 text-violet-700' : 'border-transparent text-gray-500'}`}
        >
          <History size={16} /> Riwayat Pesanan
        </button>
        <div className="ml-auto">
                      <button
                        onClick={beginManualReceipt}
                        className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
                      >
                        <Plus size={16} /> Tambah Nota Manual
                      </button>
        </div>
      </div>

      {activeTab === 'history' ? (
        <>
          <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold text-gray-900">Riwayat Nota</h2>
              <p className="text-xs text-gray-500">{getHistoryRange(historyPeriod, historyOffset).label} · Koreksi nota akan memperbarui detail dan rekap laporan. {historyCount} transaksi.</p>
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
              <div className="flex gap-1 rounded-xl bg-gray-100 p-1">
                {(['daily', 'weekly'] as const).map(period => (
                  <button
                    key={period}
                    onClick={() => { setHistoryPeriod(period); setHistoryOffset(0); setHistoryPage(0); }}
                    className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${historyPeriod === period ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}
                  >
                    {period === 'daily' ? 'Per Hari' : 'Per Minggu'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { setHistoryOffset(value => value + 1); setHistoryPage(0); }}
                  aria-label="Lihat periode sebelumnya"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-100 hover:bg-gray-200"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="min-w-40 text-center text-xs font-medium text-gray-600">{getHistoryRange(historyPeriod, historyOffset).label}</span>
                <button
                  onClick={() => { setHistoryOffset(value => Math.max(0, value - 1)); setHistoryPage(0); }}
                  disabled={historyOffset === 0}
                  aria-label="Lihat periode berikutnya"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <label className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2">
                <Search size={16} className="text-gray-400" />
                <input
                  value={historySearch}
                  onChange={event => setHistorySearch(event.target.value)}
                  placeholder="Cari di periode ini"
                  className="min-w-0 text-sm outline-none"
                />
              </label>
            </div>
          </div>
          {historyLoading ? (
            <div className="flex justify-center py-20"><Loader2 size={30} className="animate-spin text-gray-400" /></div>
          ) : visibleHistory.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white py-16 text-center text-sm text-gray-500">
              {historyReceipts.length ? 'Tidak ada nota yang cocok dengan pencarian.' : 'Belum ada riwayat transaksi.'}
            </div>
          ) : (
            <div className="space-y-3">
              {visibleHistory.map(receipt => (
                <div key={receipt.id} className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-semibold text-gray-900">{receipt.receipt_number}</span>
                      <span className="text-xs text-gray-500">{new Date(receipt.paid_at).toLocaleString('id-ID')}</span>
                    </div>
                    <p className="mt-1 text-sm text-gray-700">
                      {receipt.order_type === 'takeaway' ? 'Bawa Pulang' : `Meja ${receipt.table_number}`}
                      {receipt.customer_name && ` · ${receipt.customer_name}`}
                      {` · Pelayan ${receipt.waiter_name}`}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">
                      {(receipt.items_snapshot || []).length} jenis item · {formatCurrency(receipt.total_amount)}
                      {receipt.is_manual && ` · Nota manual${receipt.manual_reason ? `: ${
                        receipt.manual_reason === 'power_outage' ? 'Mati lampu' :
                          receipt.manual_reason === 'group' ? 'Rombongan' : 'Lainnya'
                      }` : ''}`}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      onClick={() => {
                        try {
                          printReceipt(receipt);
                        } catch (error) {
                          alert(error instanceof Error ? error.message : 'Gagal mencetak ulang nota.');
                        }
                      }}
                      className="flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      <Printer size={15} /> Print Ulang
                    </button>
                    <button
                      onClick={() => beginReceiptCorrection(receipt)}
                      className="flex items-center justify-center gap-2 rounded-xl border border-violet-200 px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50"
                    >
                      <Pencil size={15} /> Koreksi Nota
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 flex items-center justify-between">
            <button onClick={() => setHistoryPage(page => Math.max(0, page - 1))} disabled={historyPage === 0 || historyLoading} className="flex items-center gap-1 rounded-lg bg-white px-3 py-2 text-sm text-gray-600 disabled:opacity-40">
              <ChevronLeft size={16} /> Lebih baru
            </button>
            <span className="text-xs text-gray-500">Halaman {historyPage + 1} dari {Math.max(1, Math.ceil(historyCount / historyPageSize))}</span>
            <button onClick={() => setHistoryPage(page => page + 1)} disabled={(historyPage + 1) * historyPageSize >= historyCount || historyLoading} className="flex items-center gap-1 rounded-lg bg-white px-3 py-2 text-sm text-gray-600 disabled:opacity-40">
              Lebih lama <ChevronRight size={16} />
            </button>
          </div>
        </>
      ) : (
        <>
      {/* Controls */}
      <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm mb-6">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex bg-gray-100 rounded-xl p-1 gap-1">
            <button
          onClick={() => setReportType('daily')}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-all ${reportType === 'daily' ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`}
            >
              Harian
            </button>
            <button
          onClick={() => setReportType('weekly')}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-all ${reportType === 'weekly' ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`}
            >
              Mingguan
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => shiftReportDate(-1)}
              aria-label="Lihat tanggal sebelumnya"
              className="w-11 h-11 flex items-center justify-center bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
            >
              <ChevronLeft size={16} />
            </button>
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700">
              <Calendar size={15} className="flex-shrink-0 text-gray-500" />
              <span className="sr-only">Pilih tanggal laporan</span>
              <input
                type="date"
                aria-label="Pilih tanggal laporan"
                value={reportDate}
                max={todayDateValue}
                onChange={event => {
                  if (event.target.value) setReportDate(event.target.value);
                }}
                className="min-w-0 bg-transparent text-sm text-gray-800"
              />
            </label>
            <button
              onClick={() => shiftReportDate(1)}
              disabled={nextReportDisabled}
              aria-label="Lihat tanggal berikutnya"
              className="w-11 h-11 flex items-center justify-center bg-gray-100 hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-40 rounded-lg transition-colors"
            >
              <ChevronRight size={16} />
            </button>
            <span className="text-sm font-medium text-gray-700">{label}</span>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={32} className="animate-spin text-gray-400" />
        </div>
      ) : (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 mb-1">
                <ShoppingBag size={16} className="text-gray-400" />
                <span className="text-xs text-gray-500 font-medium">Total Transaksi</span>
              </div>
              <p className="text-3xl font-bold text-gray-900">{totalOrders}</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 mb-1">
                <TrendingUp size={16} className="text-gray-400" />
                <span className="text-xs text-gray-500 font-medium">Total Pendapatan</span>
              </div>
              <p className="text-2xl font-bold text-gray-900">{formatCurrency(totalRevenue)}</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 mb-1">
                <ShoppingBag size={16} className="text-gray-400" />
                <span className="text-xs text-gray-500 font-medium">Rata-rata / Transaksi</span>
              </div>
              <p className="text-2xl font-bold text-gray-900">{formatCurrency(totalOrders ? totalRevenue / totalOrders : 0)}</p>
            </div>
          </div>

          {receipts.length === 0 ? (
            <div className="text-center py-20 bg-white rounded-2xl border border-gray-100">
              <BarChart3 size={48} className="mx-auto text-gray-200 mb-3" />
              <p className="text-gray-500 font-medium">Belum ada data untuk periode ini</p>
            </div>
          ) : (
            <>
              {/* Per Kitchen */}
              <div className="space-y-4">
                {kitchenStats.filter(ks => ks.items.length > 0).map(ks => {
                  const colors = KITCHEN_COLORS[ks.kitchen];
                  return (
                    <div key={ks.kitchen} className={`bg-white rounded-2xl border ${colors.border} shadow-sm overflow-hidden`}>
                      <div className={`${colors.bg} px-5 py-3 flex items-center justify-between`}>
                        <h2 className={`font-bold ${colors.text}`}>{KITCHEN_LABELS[ks.kitchen]}</h2>
                        <span className={`font-bold ${colors.text}`}>{formatCurrency(ks.revenue)}</span>
                      </div>
                      <div className="p-4">
                        <table className="w-full">
                          <thead>
                            <tr className="text-xs text-gray-500 uppercase tracking-wider">
                              <th className="text-left pb-2 font-medium">Menu</th>
                              <th className="text-right pb-2 font-medium">Qty</th>
                              <th className="text-right pb-2 font-medium">Pendapatan</th>
                            </tr>
                          </thead>
                          <tbody>
                            {ks.items.map(p => (
                              <tr key={p.name} className="border-t border-gray-50">
                                <td className="py-2 text-sm text-gray-800">{p.name}</td>
                                <td className="py-2 text-sm text-right text-gray-600">{p.quantity}</td>
                                <td className="py-2 text-sm text-right font-medium text-gray-800">{formatCurrency(p.revenue)}</td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="border-t-2 border-gray-200">
                              <td className="pt-2 text-sm font-bold text-gray-900">Total</td>
                              <td className="pt-2 text-sm font-bold text-right text-gray-900">{ks.items.reduce((s, p) => s + p.quantity, 0)}</td>
                              <td className="pt-2 text-sm font-bold text-right text-gray-900">{formatCurrency(ks.revenue)}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Weekly daily breakdown */}
              {reportType === 'weekly' && Object.keys(dailyData).length > 0 && (
                <div className="mt-4 bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b border-gray-100">
                    <h2 className="font-bold text-gray-900">Pendapatan Per Hari</h2>
                  </div>
                  <div className="p-4">
                    <div className="space-y-2">
                      {Object.entries(dailyData).map(([day, val]) => {
                        const pct = totalRevenue > 0 ? (val / totalRevenue) * 100 : 0;
                        return (
                          <div key={day} className="flex items-center gap-3">
                            <span className="text-sm text-gray-600 w-28 flex-shrink-0">{day}</span>
                            <div className="flex-1 bg-gray-100 rounded-full h-2 overflow-hidden">
                              <div className="bg-violet-400 h-full rounded-full transition-all" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-sm font-medium text-gray-800 w-28 text-right">{formatCurrency(val)}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
        </>
      )}

      {receiptEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-900">Koreksi Nota</h2>
                <p className="text-xs text-gray-500">Nomor nota dan waktu pembayaran tetap, total dihitung ulang saat disimpan.</p>
              </div>
              <button onClick={() => setReceiptEditor(null)} aria-label="Tutup koreksi nota" className="rounded-lg p-2 text-gray-400 hover:bg-gray-100"><X size={18} /></button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="text-xs text-gray-500">{receiptEditor.orderType === 'takeaway' ? 'Jenis pesanan' : 'Nomor meja'}
                <input
                  value={receiptEditor.orderType === 'takeaway' ? 'Bawa Pulang' : receiptEditor.tableNumber}
                  readOnly={receiptEditor.orderType === 'takeaway'}
                  onChange={event => setReceiptEditor(prev => prev && ({ ...prev, tableNumber: event.target.value }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800 read-only:bg-gray-50"
                />
              </label>
              <label className="text-xs text-gray-500">Nama pelanggan
                <input value={receiptEditor.customerName} onChange={event => setReceiptEditor(prev => prev && ({ ...prev, customerName: event.target.value }))} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800" />
              </label>
              <label className="text-xs text-gray-500">Nama pelayan
                <input value={receiptEditor.waiterName} onChange={event => setReceiptEditor(prev => prev && ({ ...prev, waiterName: event.target.value }))} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800" />
              </label>
            </div>
            <div className="mt-4 space-y-3">
              {receiptEditor.items.map((item, index) => (
                <div key={`${item.name}-${index}`} className="rounded-xl border border-gray-100 p-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    <input aria-label="Nama item" value={item.name} onChange={event => setReceiptEditor(prev => prev && ({ ...prev, items: prev.items.map((row, i) => i === index ? { ...row, name: event.target.value } : row) }))} placeholder="Nama item" className="col-span-2 rounded-lg border border-gray-200 px-2 py-2 text-sm sm:col-span-2" />
                    <input aria-label="Harga item" type="number" min="0" value={item.price} onChange={event => setReceiptEditor(prev => prev && ({ ...prev, items: prev.items.map((row, i) => i === index ? { ...row, price: Number(event.target.value) } : row) }))} className="rounded-lg border border-gray-200 px-2 py-2 text-sm" />
                    <input aria-label="Jumlah item" type="number" min="1" step="1" value={item.quantity} onChange={event => setReceiptEditor(prev => prev && ({ ...prev, items: prev.items.map((row, i) => i === index ? { ...row, quantity: Number(event.target.value) } : row) }))} className="rounded-lg border border-gray-200 px-2 py-2 text-sm" />
                    <select aria-label="Kategori dapur" value={item.kitchen} onChange={event => setReceiptEditor(prev => prev && ({ ...prev, items: prev.items.map((row, i) => i === index ? { ...row, kitchen: event.target.value as Kitchen } : row) }))} className="rounded-lg border border-gray-200 px-2 py-2 text-sm">
                      {(['cafe', 'pastry', 'prasmanan', 'restoran'] as Kitchen[]).map(kitchen => <option key={kitchen} value={kitchen}>{KITCHEN_LABELS[kitchen]}</option>)}
                    </select>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-xs text-gray-500">Subtotal: {formatCurrency(item.price * item.quantity)}</span>
                    <button onClick={() => setReceiptEditor(prev => prev && ({ ...prev, items: prev.items.filter((_, i) => i !== index) }))} className="flex items-center gap-1 text-xs font-medium text-red-500 hover:text-red-700">
                      <Trash2 size={13} /> Hapus item
                    </button>
                  </div>
                </div>
              ))}
              <button
                onClick={() => setReceiptEditor(prev => prev && ({ ...prev, items: [...prev.items, { name: '', price: 0, quantity: 1, subtotal: 0, kitchen: 'cafe' }] }))}
                className="flex items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50"
              >
                <Plus size={15} /> Tambah item
              </button>
            </div>
            <div className="mt-5 flex flex-col gap-3 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="font-bold text-gray-900">Total baru: {formatCurrency(receiptEditor.items.reduce((sum, item) => sum + item.price * item.quantity, 0))}</span>
              <div className="flex justify-end gap-2">
                <button onClick={() => setReceiptEditor(null)} disabled={savingReceipt} className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-600">Batal</button>
                <button onClick={() => void saveReceiptCorrection()} disabled={savingReceipt} className="flex items-center gap-2 rounded-xl bg-violet-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {savingReceipt ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Simpan Koreksi
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {manualReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="manual-receipt-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 id="manual-receipt-title" className="text-lg font-bold text-gray-900">Tambah Nota Manual</h2>
                <p className="text-xs text-gray-500">Masukkan transaksi yang dicatat di luar sistem. Total dihitung otomatis.</p>
              </div>
              <button
                onClick={() => setManualReceipt(null)}
                disabled={savingManualReceipt}
                aria-label="Tutup form nota manual"
                className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600 disabled:cursor-not-allowed"
              >
                <X size={18} />
              </button>
            </div>
            {manualMenuError && <p role="status" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{manualMenuError}</p>}
            {loadingManualMenu && <p className="mb-3 text-sm text-gray-600">Memuat daftar menu...</p>}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs text-gray-600">Tanggal dan jam transaksi
                <input
                  type="datetime-local"
                  required
                  value={manualReceipt.paidAt}
                  max={toLocalDateTimeValue(new Date())}
                  onChange={event => setManualReceipt(prev => prev && ({ ...prev, paidAt: event.target.value }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                />
              </label>
              <label className="text-xs text-gray-600">Alasan nota manual
                <select
                  value={manualReceipt.reason}
                  onChange={event => setManualReceipt(prev => prev && ({ ...prev, reason: event.target.value as ManualReceiptReason }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                >
                  <option value="">Pilih jika ingin dicatat</option>
                  <option value="power_outage">Mati lampu</option>
                  <option value="group">Rombongan</option>
                  <option value="other">Lainnya</option>
                </select>
              </label>
              <label className="text-xs text-gray-600">Jenis pesanan
                <select
                  value={manualReceipt.orderType}
                  onChange={event => setManualReceipt(prev => prev && ({ ...prev, orderType: event.target.value as OrderType }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                >
                  <option value="dine_in">Makan di tempat</option>
                  <option value="takeaway">Bawa pulang</option>
                </select>
              </label>
              {manualReceipt.orderType === 'dine_in' && (
                <label className="text-xs text-gray-600">Nomor meja
                  <input
                    required
                    value={manualReceipt.tableNumber}
                    onChange={event => setManualReceipt(prev => prev && ({ ...prev, tableNumber: event.target.value }))}
                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                  />
                </label>
              )}
              <label className="text-xs text-gray-600">Nama rombongan / pelanggan (opsional)
                <input
                  value={manualReceipt.customerName}
                  onChange={event => setManualReceipt(prev => prev && ({ ...prev, customerName: event.target.value }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                />
              </label>
              <label className="text-xs text-gray-600">Nama pelayan
                <input
                  required
                  value={manualReceipt.waiterName}
                  onChange={event => setManualReceipt(prev => prev && ({ ...prev, waiterName: event.target.value }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                />
              </label>
            </div>

            <div className="mt-4 space-y-3">
              {manualReceipt.items.map((item, index) => {
                const menuQuery = item.menuSearch.trim().toLocaleLowerCase();
                const menuSuggestions = menuQuery
                  ? manualMenuItems
                    .filter(menuItem => menuItem.name.toLocaleLowerCase().includes(menuQuery))
                    .sort((first, second) =>
                      Number(second.name.toLocaleLowerCase().startsWith(menuQuery)) -
                      Number(first.name.toLocaleLowerCase().startsWith(menuQuery))
                    )
                    .slice(0, 8)
                  : [];

                return (
                  <div key={`manual-${index}`} className="rounded-xl border border-gray-100 p-3">
                    <div
                      className="relative"
                      onBlur={event => {
                        const nextTarget = event.relatedTarget;
                        if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
                          setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? { ...row, menuOpen: false } : row),
                          }));
                        }
                      }}
                    >
                      <label className="block text-xs text-gray-600">Cari menu
                        <input
                          type="search"
                          value={item.menuSearch}
                          placeholder="Ketik 1 huruf atau lebih"
                          aria-label={`Cari menu untuk item ${index + 1}`}
                          autoComplete="off"
                          onFocus={() => setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? { ...row, menuOpen: true } : row),
                          }))}
                          onChange={event => setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? {
                              ...row,
                              menuSearch: event.target.value,
                              menuItemId: '',
                              menuOpen: true,
                              menuActiveIndex: null,
                            } : row),
                          }))}
                          onKeyDown={event => {
                            if (event.key === 'Escape') {
                              setManualReceipt(prev => prev && ({
                                ...prev,
                                items: prev.items.map((row, i) => i === index ? {
                                  ...row,
                                  menuOpen: false,
                                  menuActiveIndex: null,
                                } : row),
                              }));
                            } else if (event.key === 'ArrowDown' && menuSuggestions.length > 0) {
                              event.preventDefault();
                              setManualReceipt(prev => prev && ({
                                ...prev,
                                items: prev.items.map((row, i) => i === index ? {
                                  ...row,
                                  menuOpen: true,
                                  menuActiveIndex: Math.min((row.menuActiveIndex ?? -1) + 1, menuSuggestions.length - 1),
                                } : row),
                              }));
                            } else if (event.key === 'ArrowUp' && menuSuggestions.length > 0) {
                              event.preventDefault();
                              setManualReceipt(prev => prev && ({
                                ...prev,
                                items: prev.items.map((row, i) => i === index ? {
                                  ...row,
                                  menuOpen: true,
                                  menuActiveIndex: row.menuActiveIndex === null
                                    ? menuSuggestions.length - 1
                                    : Math.max(0, row.menuActiveIndex - 1),
                                } : row),
                              }));
                            } else if (event.key === 'Enter' && item.menuActiveIndex !== null) {
                              const selectedMenuItem = menuSuggestions[item.menuActiveIndex];
                              if (selectedMenuItem) {
                                event.preventDefault();
                                chooseManualMenuItem(index, selectedMenuItem);
                              }
                            }
                          }}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                        />
                      </label>
                      {item.menuOpen && menuQuery && (
                        <ul
                          id={`manual-menu-suggestions-${index}`}
                          className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
                        >
                          {menuSuggestions.length ? menuSuggestions.map((menuItem, suggestionIndex) => (
                            <li key={menuItem.id}>
                              <button
                                type="button"
                                onMouseDown={event => event.preventDefault()}
                                onMouseEnter={() => setManualReceipt(prev => prev && ({
                                  ...prev,
                                  items: prev.items.map((row, i) => i === index ? {
                                    ...row,
                                    menuActiveIndex: suggestionIndex,
                                  } : row),
                                }))}
                                onClick={() => chooseManualMenuItem(index, menuItem)}
                                aria-current={item.menuActiveIndex === suggestionIndex ? 'true' : undefined}
                                className={`flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-gray-800 hover:bg-violet-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600 ${
                                  item.menuActiveIndex === suggestionIndex ? 'bg-violet-50' : ''
                                }`}
                              >
                                <span>{menuItem.name}</span>
                                <span className="shrink-0 text-gray-600">{formatCurrency(getDiscountedPrice(menuItem))}</span>
                              </button>
                            </li>
                          )) : (
                            <li role="status" className="px-3 py-2 text-sm text-gray-600">
                              Tidak ada menu yang cocok. Nama item tetap bisa diisi manual.
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-7">
                      <label className="col-span-2 text-xs text-gray-600 sm:col-span-2">Nama item
                        <input
                          value={item.name}
                          onChange={event => setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? { ...row, name: event.target.value } : row),
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-800"
                        />
                      </label>
                      <label className="text-xs text-gray-600">Harga satuan
                        <input
                          aria-label={`Harga satuan item ${index + 1}`}
                          type="number"
                          min="0"
                          value={item.price}
                          onChange={event => setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? { ...row, price: Number(event.target.value) } : row),
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-800"
                        />
                      </label>
                      <label className="text-xs text-gray-600">Jumlah
                        <input
                          aria-label={`Jumlah item ${index + 1}`}
                          type="number"
                          min="1"
                          step="1"
                          value={item.quantity}
                          onChange={event => setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? { ...row, quantity: Number(event.target.value) } : row),
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-800"
                        />
                      </label>
                      <label className="col-span-2 text-xs text-gray-600 sm:col-span-1">Kategori
                        <select
                          value={item.kitchen}
                          onChange={event => setManualReceipt(prev => prev && ({
                            ...prev,
                            items: prev.items.map((row, i) => i === index ? { ...row, kitchen: event.target.value as Kitchen } : row),
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-800"
                        >
                          {(['cafe', 'pastry', 'prasmanan', 'restoran'] as Kitchen[]).map(kitchen => (
                            <option key={kitchen} value={kitchen}>{KITCHEN_LABELS[kitchen]}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-xs text-gray-500">Subtotal: {formatCurrency(item.price * item.quantity)}</span>
                      <button
                        onClick={() => setManualReceipt(prev => prev && ({
                          ...prev,
                          items: prev.items.filter((_, i) => i !== index),
                        }))}
                        disabled={manualReceipt.items.length === 1}
                        className="flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 size={13} /> Hapus item
                      </button>
                    </div>
                  </div>
                );
              })}
              <button
                onClick={() => setManualReceipt(prev => prev && ({
                  ...prev,
                  items: [...prev.items, {
                    menuItemId: '',
                    menuSearch: '',
                    menuOpen: false,
                    menuActiveIndex: null,
                    name: '',
                    price: 0,
                    quantity: 1,
                    subtotal: 0,
                    kitchen: 'cafe',
                  }],
                }))}
                className="flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                <Plus size={15} /> Tambah item
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-gray-100 pt-4 sm:grid-cols-2">
              <label className="text-xs text-gray-600">Metode pembayaran
                <select
                  value={manualReceipt.paymentMethod}
                  onChange={event => setManualReceipt(prev => prev && ({ ...prev, paymentMethod: event.target.value as ManualReceiptDraft['paymentMethod'] }))}
                  className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                >
                  <option value="cash">Tunai</option>
                  <option value="qris">QRIS</option>
                  <option value="transfer">Transfer</option>
                </select>
              </label>
              {manualReceipt.paymentMethod === 'cash' && (
                <label className="text-xs text-gray-600">Jumlah dibayar (opsional)
                  <input
                    type="number"
                    min="0"
                    placeholder={String(manualReceipt.items.reduce((sum, item) => sum + item.price * item.quantity, 0))}
                    value={manualReceipt.amountPaid}
                    onChange={event => setManualReceipt(prev => prev && ({ ...prev, amountPaid: event.target.value }))}
                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                  />
                </label>
              )}
              <p className="font-bold text-gray-900 sm:col-span-2">
                Total: {formatCurrency(manualReceipt.items.reduce((sum, item) => sum + item.price * item.quantity, 0))}
              </p>
            </div>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                onClick={() => setManualReceipt(null)}
                disabled={savingManualReceipt}
                className="min-h-11 rounded-xl border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Batal
              </button>
              <button
                onClick={() => void saveManualReceipt()}
                disabled={savingManualReceipt}
                className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-violet-500 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingManualReceipt ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                Simpan Nota
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
