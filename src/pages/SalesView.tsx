import { saleActivity, cashPart, tenders, orderNumber, dailyTotals, shopDay, invoiceDiscount, paidDiscounts, discountRate } from '../lib/saleActivity';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  MoreHorizontal,
  Printer,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { api, Settings, Transaction, User } from '../api/client';
import { useLocale } from '../i18n/LocaleContext';
import { uiLocale, Locale } from '../i18n/translations';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { Checkbox } from '../components/ui/checkbox';
import { Card, CardContent } from '../components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../components/ui/dialog';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Skeleton } from '../components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip';
import { printReceipt, printReportPdf } from '../lib/printing';
import { buildInvoicePdf, buildSalesReportPdf } from '../lib/reportPdf';
import { buildCsv, buildWorkbook, downloadFile, downloadCsv, salesRows } from '../lib/export';
import { getPosBridge, isElectronBridge } from '../bridge';
import Invoice from '../components/Invoice';
import { toast } from 'sonner';
import { DataTable, ColumnDef } from '../components/DataTable';
import { DateRangePicker, type PickerValue } from '../components/DateRangePicker';
import { buildDateRange } from '../lib/dateRange';

type Props = {
  symbol: string;
  settings: Settings | null;
  onClose?: () => void;
  initialStatus?: string;
  initialUserId?: number;
  initialVoidFilter?: boolean;
};

function formatTxDate(dateStr: string, locale: Locale) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return { day: dateStr, time: '' };
  const day = d.toLocaleDateString(uiLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const time = d.toLocaleTimeString(uiLocale(locale), {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return { day, time };
}

function getPaymentInfo(row: Transaction) {
  if (row.payment_breakdown && row.payment_breakdown.length > 1) {
    return 'Split';
  }
  if (row.payment_breakdown && row.payment_breakdown.length === 1) {
    const m = row.payment_breakdown[0].method || 'cash';
    return m.charAt(0).toUpperCase() + m.slice(1);
  }
  if (row.payment_type === 2) return 'Card';
  if (row.payment_type === 3) return 'UPI';
  return 'Cash';
}

function getItemCount(row: Transaction) {
  if (!row.items || !Array.isArray(row.items)) return 0;
  return row.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
}

function getStatusBadge(status: number, t: (key: string, vars?: Record<string, string | number>) => string) {
  if (status === 1) {
    return (
      <Badge className="bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 font-semibold px-2 py-0.5 text-xs rounded-sm">
        {t('sales.status.paid')}
      </Badge>
    );
  }
  if (status === 2) {
    return (
      <Badge variant="destructive" className="font-semibold px-2 py-0.5 text-xs rounded-sm">
        {t('sales.status.voided')}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="font-semibold px-2 py-0.5 text-xs rounded-sm">
      {t('sales.status.open')}
    </Badge>
  );
}

export default function SalesView({
  symbol,
  settings,
  onClose,
  initialStatus = 'all',
  initialUserId = 0,
  initialVoidFilter = false,
}: Props) {
  const { t, locale } = useLocale();
  const [rows, setRows] = useState<Transaction[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [userId, setUserId] = useState<string>(String(initialUserId));
  const [status, setStatus] = useState<string>(initialVoidFilter ? '2' : initialStatus);
  const [dateValue, setDateValue] = useState<PickerValue>({
    preset: 'today',
    range: buildDateRange('today'),
  });

  // Modals
  const [invoice, setInvoice] = useState<Transaction | null>(null);
  const [reason, setReason] = useState('');
  const [action, setAction] = useState('');
  const [voidTx, setVoidTx] = useState<Transaction | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const loadData = async () => {
    setError(null);
    setLoading(true);
    try {
      const [allTx, allUsers] = await Promise.all([
        api.getAllTransactions(),
        api.getUsers().catch(() => [] as User[]),
      ]);
      setRows(saleActivity(allTx));
      setUsers(allUsers);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('sales.failedLoad'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    const timer = setInterval(() => {
      setDateValue((current) => {
        if (current.preset === 'custom' || current.range.end >= new Date().toISOString()) return current;
        return { preset: current.preset, range: buildDateRange(current.preset) };
      });
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Handle Void
  const confirmVoid = async () => {
    if (!voidTx) return;
    setActionLoading(true);
    try {
      await api.request(`/transactions/${voidTx.id}/void`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          reason,
          till: settings?.till || 1,
          cash: cashPart(voidTx),
          amount: voidTx.total,
        }),
      });
      toast.success(action === 'refund' ? 'Refund recorded' : 'Order cancelled');
      setVoidTx(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('sales.voidFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  const filteredRows = useMemo(() => {
    let list = [...rows];

    // Cashier filter
    if (userId !== '0') {
      list = list.filter((r) => String(r.user_id) === userId || r.user === userId);
    }

    // Status filter
    if (status !== 'all') {
      const sNum = parseInt(status, 10);
      list = list.filter((r) => (r.refunded ? (r.payout ? sNum === 2 : sNum === 1) : r.status === sNum));
    }

    const { start, end } = dateValue.range;
    return list.filter((r) => r.date >= start && r.date <= end);
  }, [rows, userId, status, dateValue]);

  // Keep one row per receipt for same-day refunds. Totals and exports retain both entries.
  const displayRows = useMemo(() => {
    const originals = new Map(filteredRows.filter((r) => !r.payout).map((r) => [r.id, shopDay(r.date)]));
    return filteredRows.filter((r) => !r.payout || originals.get(-r.id) !== shopDay(r.date));
  }, [filteredRows]);
  const discounts = useMemo(() => paidDiscounts(filteredRows), [filteredRows]);
  const days = useMemo(() => dailyTotals(filteredRows), [filteredRows]);
  const summary = useMemo(
    () =>
      days.reduce(
        (sum, [, day]) => ({
          net: sum.net + day.net,
          cash: sum.cash + day.cash,
          refunds: sum.refunds + day.refunds,
          count: sum.count + day.count,
        }),
        { net: 0, cash: 0, refunds: 0, count: 0 },
      ),
    [days],
  );
  const duplicates = useMemo(() => {
    const seen = new Set<string>(),
      repeated = new Set<string>();
    for (const r of rows)
      if (r.ref_number && !r.payout && r.status !== 0) {
        if (seen.has(r.ref_number)) repeated.add(r.ref_number);
        seen.add(r.ref_number);
      }
    return repeated;
  }, [rows]);

  // Column definitions for DataTable
  const columns = useMemo<ColumnDef<Transaction>[]>(
    () => [
      {
        id: 'invoice',
        header: 'Order / invoice',
        accessorKey: 'ref_number',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="font-semibold text-foreground text-sm leading-tight">
                {r.status === 0 ? 'Held' : '#' + orderNumber(r)}
              </div>
              <div className="text-xs text-muted-foreground">
                {r.ref_number || 'Record ' + Math.abs(r.id)}
              </div>
              {duplicates.has(r.ref_number) && (
                <Badge variant="destructive">Duplicate · Record {Math.abs(r.id)}</Badge>
              )}
            </div>
          );
        },
        meta: { align: 'left' },
      },
      {
        id: 'date',
        header: t('sales.h.date'),
        accessorKey: 'date',
        cell: ({ row }) => {
          const { day, time } = formatTxDate(row.original.date, locale);
          return (
            <div>
              <div className="text-sm font-medium text-foreground leading-tight">{day}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{time}</div>
            </div>
          );
        },
        meta: { align: 'left' },
      },
      {
        id: 'customer',
        header: t('sales.h.customer'),
        accessorKey: 'customer_name',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="font-semibold text-foreground text-sm leading-tight">
                {r.customer_name || t('common.walkinCustomer')}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 capitalize">
                {r.fulfillment || t('common.walkin')}
              </div>
            </div>
          );
        },
        meta: { align: 'left' },
      },
      {
        id: 'cashier',
        header: t('sales.h.staff'),
        accessorKey: 'user',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="text-sm font-medium text-foreground leading-tight">
                {r.user || t('sales.trimmed')}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {t('sales.tillLabel', { till: r.till || 1 })}
              </div>
            </div>
          );
        },
        meta: { align: 'left' },
      },
      {
        id: 'order',
        header: 'Fulfillment',
        accessorKey: 'fulfillment',
        cell: ({ row }) => (
          <span className="text-sm capitalize text-muted-foreground">
            {row.original.fulfillment || t('common.walkin')}
          </span>
        ),
        meta: { align: 'left' },
      },
      {
        id: 'items',
        header: t('sales.h.items'),
        accessorKey: 'id',
        cell: ({ row }) => (
          <span className="text-sm font-medium text-foreground">{getItemCount(row.original)}</span>
        ),
        meta: { align: 'center' },
      },
      {
        id: 'total',
        header: t('common.total'),
        accessorKey: 'total',
        cell: ({ row }) => {
          const tx = row.original;
          const discount = !tx.payout && invoiceDiscount(tx);
          return (
            <div className="flex flex-col items-end gap-1">
              <span className="text-sm font-bold text-foreground">
                {symbol}{Number(tx.total || 0).toFixed(2)}
              </span>
              {discount && discount.discountCents > 0 && (
                <Badge variant="secondary" className="text-xs tabular-nums">
                  {t('inv.discount')} {symbol} {(discount.discountCents / 100).toFixed(2)} · {discountRate(discount)}%
                </Badge>
              )}
            </div>
          );
        },
        meta: { align: 'right' },
      },
      {
        id: 'payment',
        header: t('sales.h.payment'),
        accessorKey: 'payment_type',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="text-sm font-medium text-foreground leading-tight">{getPaymentInfo(r)}</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {r.payout
                  ? 'Returned'
                  : r.refunded && r.reversed_at
                    ? 'Refunded ' + shopDay(r.reversed_at)
                    : r.status === 0
                      ? 'Unpaid'
                      : t('sales.paidSuffix', { amount: `${symbol}${Number(r.paid || 0).toFixed(2)}` })}
              </div>
            </div>
          );
        },
        meta: { align: 'left' },
      },
      {
        id: 'status',
        header: t('sales.h.status'),
        accessorKey: 'status',
        cell: ({ row }) =>
          row.original.refunded ? (
            <Badge variant={row.original.payout ? 'destructive' : 'outline'}>
              {row.original.payout ? 'Refund' : 'Refunded'}
            </Badge>
          ) : (
            getStatusBadge(row.original.status, t)
          ),
        meta: { align: 'left' },
      },
      {
        id: 'actions',
        header: t('sales.h.actions'),
        accessorKey: 'id',
        cell: ({ row }) => {
          const r = row.original;
          if (r.payout) return <span>Returned to customer</span>;
          return (
            <div className="flex items-center justify-end gap-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8 rounded-md"
                      aria-label={t('sales.viewInvoice')}
                      onClick={() => setInvoice(r)}
                    >
                      <Eye className="size-3.5 text-muted-foreground" />
                    </Button>
                  }
                />
                <TooltipContent>{t('sales.viewInvoice')}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8 rounded-md"
                      aria-label={t('sales.printReceipt')}
                      onClick={() => {
                        void printReceipt(r, settings, false);
                      }}
                    >
                      <Printer className="size-3.5 text-muted-foreground" />
                    </Button>
                  }
                />
                <TooltipContent>{t('sales.printReceipt')}</TooltipContent>
              </Tooltip>

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8 rounded-md"
                      aria-label={t('sales.moreActions')}
                    >
                      <MoreHorizontal className="size-3.5 text-muted-foreground" />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => setInvoice(r)}>
                    <Eye className="size-4 mr-2" /> {t('sales.viewDetails')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { void printReceipt(r, settings, false); }}>
                    <Printer className="size-4 mr-2" /> {t('sales.printReceipt')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => printReportPdf(buildInvoicePdf({ settings, tx: r }))}>
                    <FileText className="size-4 mr-2" /> Print PDF invoice
                  </DropdownMenuItem>
                  {r.status === 1 && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => {
                        setReason('');
                        setAction('');
                        setVoidTx(r);
                      }}
                    >
                      <Ban className="size-4 mr-2" /> Refund or cancel
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
        enableSorting: false,
        enableFiltering: false,
        meta: { align: 'right', className: 'pr-4' },
      },
    ],
    [symbol, settings, t, locale, duplicates],
  );

  // Print handler (defined before toolbar to avoid temporal dead zone)
  const handlePrintReport = async () => {
    try {
      const r = dateValue.range;
      const report = await api.getReportSummary({
        start: r.start,
        end: r.end,
      });
      printReportPdf(
        buildSalesReportPdf({
          settings,
          start: r.start,
          end: r.end,
          report,
        }),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('sales.generateFailed'));
    }
  };

  // Toolbar for export/print
  const toolbar = (
    <div className="flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="outline" size="sm" className="h-9 gap-2">
              <Upload className="size-4" />
              <span>{t('sales.export')}</span>
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => handleExport('xlsx')}>
            <FileSpreadsheet className="size-4 mr-2" /> {t('sales.exportExcel')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleExport('csv')}>
            <FileText className="size-4 mr-2" /> {t('sales.exportCsv')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button variant="outline" size="sm" className="h-9 gap-2" onClick={handlePrintReport}>
        <Printer className="size-4" />
        <span>{t('sales.printReport')}</span>
      </Button>
    </div>
  );

  const summaryCards = (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {Object.entries({
          'Net sales': summary.net,
          'Net orders': summary.count,
          'Cash after refunds': summary.cash,
          Refunds: summary.refunds,
        }).map(([label, n]) => (
          <Card key={label}>
            <CardContent>
              <p className="text-muted-foreground">{label}</p>
              <strong className="text-xl">{label === 'Net orders' ? n : symbol + ' ' + n.toFixed(2)}</strong>
            </CardContent>
          </Card>
        ))}
        <Card className="col-span-2 lg:col-span-1">
          <CardContent>
            <p className="text-muted-foreground">Total discount</p>
            <strong className="text-xl tabular-nums">
              {symbol} {(discounts.discountCents / 100).toFixed(2)}
            </strong>
            <p className="text-xs text-muted-foreground">
              {discountRate(discounts)}% of paid sales before discounts and tax
            </p>
          </CardContent>
        </Card>
      </div>
      {days.length > 0 && (
        <Card>
          <CardContent className="max-h-64 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {['Day', 'Net orders', 'Cash', 'Card', 'Mobile', 'Refunds', 'Discount', 'Discount %', 'Net sales'].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {days.map(([day, d]) => (
                  <TableRow key={day}>
                    <TableCell>
                      <Button
                        variant="link"
                        onClick={() =>
                          setDateValue({
                            preset: 'custom',
                            range: {
                              ...buildDateRange('today', new Date(day + 'T12:00:00')),
                              preset: 'custom',
                            },
                          })
                        }
                      >
                        {day}
                      </Button>
                    </TableCell>
                    <TableCell>{d.count}</TableCell>
                    {[d.cash, d.card, d.mobile, d.refunds].map((v, i) => (
                      <TableCell key={i}>
                        {symbol} {v.toFixed(2)}
                      </TableCell>
                    ))}
                    <TableCell>{symbol} {(d.discountCents / 100).toFixed(2)}</TableCell>
                    <TableCell>{discountRate(d)}%</TableCell>
                    <TableCell>{symbol} {d.net.toFixed(2)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );

  // Export handlers
  const handleExport = async (format: 'xlsx' | 'csv') => {
    const targetRows = filteredRows;

    if (targetRows.length === 0) {
      toast.error(t('sales.noTransactions'));
      return;
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const exportData = salesRows(targetRows);

    try {
      if (format === 'xlsx') {
        const workbook = buildWorkbook([{ name: 'Sales', rows: exportData }]);
        let binary = '';
        new Uint8Array(workbook).forEach((b) => (binary += String.fromCharCode(b)));
        const data = btoa(binary);
        const bridge = getPosBridge();
        await bridge.saveFile({
          defaultName: `sales-export-${dateStamp}.xlsx`,
          type: 'xlsx',
          data,
        });
        toast.success(t('sales.exportedXlsx', { count: targetRows.length }));
      } else {
        const headers = Object.keys(exportData[0] || {});
        const csvRows = exportData.map((r) => headers.map((h) => r[h] ?? ''));
        const csvContent = buildCsv(headers, csvRows);
        const bridge = getPosBridge();
        if (isElectronBridge()) {
          const bytes = new TextEncoder().encode(csvContent);
          let bin = '';
          bytes.forEach((b) => (bin += String.fromCharCode(b)));
          await bridge.saveFile({
            defaultName: `sales-export-${dateStamp}.csv`,
            type: 'csv',
            data: btoa(bin),
          });
        } else {
          downloadCsv(`sales-export-${dateStamp}.csv`, headers, csvRows);
        }
        toast.success(t('sales.exportedCsv', { count: targetRows.length }));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('sales.exportFailed'));
    }
  };

  // Date range selection via the shared DateRangePicker
  const handleDatePick = setDateValue;

  // Filter bar additional filters
  const additionalFilters = useMemo(
    () => (
      <>
        <DateRangePicker value={dateValue} onChange={handleDatePick} />

        {/* Cashier Selector */}
        <Select
          value={userId}
          onValueChange={(val) => {
            setUserId(val || '0');
          }}
        >
          <SelectTrigger className="w-[160px] h-9">
            <SelectValue placeholder={t('sales.allCashiers')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="0">{t('sales.allCashiers')}</SelectItem>
            {users.map((u) => (
              <SelectItem key={u.id} value={String(u.id)}>
                {u.fullname}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Status Selector */}
        <Select
          value={status}
          onValueChange={(val) => {
            setStatus(val || 'all');
          }}
        >
          <SelectTrigger className="w-[150px] h-9">
            <SelectValue placeholder={t('sales.allStatuses')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('sales.allStatuses')}</SelectItem>
            <SelectItem value="1">{t('sales.status.paid')}</SelectItem>
            <SelectItem value="0">{t('sales.unpaidHold')}</SelectItem>
            <SelectItem value="2">Voids and refunds</SelectItem>
          </SelectContent>
        </Select>

        {/* Clear Button */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setUserId('0');
            setStatus('all');
            setDateValue({ preset: 'today', range: buildDateRange('today') });
          }}
          className="h-9 gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
          <span>{t('payment.clear')}</span>
        </Button>
      </>
    ),
    [userId, status, dateValue, users, t],
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-foreground">{t('sales.header')}</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-foreground">{t('sales.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('sales.headerDesc')}</p>
        </div>

        <div className="flex items-center gap-2">{toolbar}</div>
      </div>

      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {/* DataTable */}
      <DataTable<Transaction>
        key={dateValue.range.start + dateValue.range.end + status + userId}
        columns={columns}
        data={displayRows}
        rowNumberHeader={t('sales.h.serial')}
        keyField="id"
        searchPlaceholder={t('sales.searchPlaceholder')}
        pageSize={12}
        showSearch={true}
        showPagination={true}
        showColumnVisibility={true}
        showRowSelection={false}
        loading={loading}
        emptyMessage={t('sales.empty')}
        // toolbar={toolbar}
        summary={summaryCards}
        additionalFilters={additionalFilters}
      />

      {/* Invoice Modal */}
      <Dialog open={!!invoice} onOpenChange={(open) => !open && setInvoice(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('sales.invoiceDetails')}</DialogTitle>
          </DialogHeader>
          {invoice && <Invoice tx={invoice} settings={settings} symbol={symbol} />}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setInvoice(null)}>
              {t('common.close')}
            </Button>
            <Button
              variant="default"
              onClick={() => invoice && printReportPdf(buildInvoicePdf({ settings, tx: invoice }))}
            >
              <Printer className="size-4 mr-1.5" /> {t('till.print')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Void Confirmation Dialog */}
      <AlertDialog open={!!voidTx} onOpenChange={(open) => !open && setVoidTx(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reverse order {voidTx?.ref_number}</AlertDialogTitle>
            <AlertDialogDescription>
              Only select refund if money is being returned through the original payment methods.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {voidTx && (
            <p>
              Till {settings?.till || 1} ·{' '}
              {tenders(voidTx)
                .map((p) => p.method + ' ' + symbol + ' ' + Number(p.amount).toFixed(2))
                .join(' + ')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant={action === 'refund' ? 'default' : 'outline'} onClick={() => setAction('refund')}>
              Full refund
            </Button>
            <Button variant={action === 'void' ? 'default' : 'outline'} onClick={() => setAction('void')}>
              Cancel · No cash returned
            </Button>
          </div>
          <Input
            aria-label="Reason"
            placeholder="Reason for reversal"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={actionLoading}>{t('common.cancel')}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={actionLoading || !action || !reason.trim()}
              onClick={confirmVoid}
            >
              {action === 'refund' ? 'Confirm refund' : 'Confirm cancellation'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
