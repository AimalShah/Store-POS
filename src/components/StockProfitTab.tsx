import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  Equal,
  Minus,
  Package,
  PackageX,
  RefreshCw,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Utensils,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, Ingredient } from '../api/client';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { Skeleton } from './ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { downloadCsv } from '../lib/export';
import { highlight } from '../lib/highlight';

type RangeKey = 'today' | 'week' | 'month' | '30d' | 'all';
type GroupBy = 'day' | 'week' | 'month';
type ReduceKind = 'usage' | 'wastage';

type ProfitReport = {
  groupBy: GroupBy;
  summary: {
    stockCost: number;
    wastageCost: number;
    salesRevenue: number;
    grossProfit?: number;
    profit: number;
    marginPercent: number;
    stockWorth: number;
  };
  periods: Array<{
    period: string;
    label: string;
    stockCost: number;
    wastageCost: number;
    salesRevenue: number;
    grossProfit?: number;
    profit: number;
    marginPercent: number;
    saleCount: number;
    restockCount: number;
  }>;
};

function computeRange(key: RangeKey): { start?: string; end?: string } {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  if (key === 'all') return {};
  if (key === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  if (key === 'week') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const offset = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - offset);
    start.setHours(0, 0, 0, 0);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  if (key === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function StockProfitTab({ symbol = 'Rs' }: { symbol?: string }) {
  const [range, setRange] = useState<RangeKey>('month');
  const [groupBy, setGroupBy] = useState<GroupBy>('week');
  const [data, setData] = useState<ProfitReport | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Reduce Stock (Usage / Wastage) dialog
  const [reduceKind, setReduceKind] = useState<ReduceKind | null>(null);
  const [reduceId, setReduceId] = useState('');
  const [reduceQty, setReduceQty] = useState('');
  const [reduceNote, setReduceNote] = useState('');
  const [reduceBusy, setReduceBusy] = useState(false);
  const [reduceError, setReduceError] = useState('');

  const fmt = (n: number) => `${symbol} ${Number(n || 0).toFixed(2)}`;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { start, end } = computeRange(range);
      const [res, ings] = await Promise.all([
        api.getStockProfitReport({ start, end, groupBy }),
        api.getIngredients(),
      ]);
      setData(res);
      setIngredients(ings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load profit report');
    } finally {
      setLoading(false);
    }
  }, [range, groupBy]);

  useEffect(() => {
    void load();
  }, [load]);

  const openReduce = (kind: ReduceKind) => {
    setReduceError('');
    setReduceId('');
    setReduceQty('');
    setReduceNote('');
    setReduceKind(kind);
  };

  const reduceItem = ingredients.find((i) => i.id === Number(reduceId)) || null;
  const reduceQtyNum = Number(reduceQty) || 0;
  const reduceEstCost = reduceItem
    ? Math.round(reduceQtyNum * (reduceItem.costPerUnit || 0) * 100) / 100
    : 0;
  const canSubmitReduce =
    !!reduceKind &&
    !!reduceItem &&
    reduceQtyNum > 0 &&
    (reduceKind === 'usage' || reduceNote.trim().length > 0);

  const submitReduce = async () => {
    if (!canSubmitReduce || !reduceKind || !reduceItem) return;
    setReduceBusy(true);
    setReduceError('');
    try {
      await api.logUsage({
        ingredientId: reduceItem.id,
        quantity: reduceQtyNum,
        type: reduceKind,
        note: reduceNote.trim(),
      });
      toast.success(
        reduceKind === 'usage'
          ? `Used ${reduceQtyNum} ${reduceItem.unit} of ${reduceItem.name}`
          : `Wastage logged: ${reduceQtyNum} ${reduceItem.unit} of ${reduceItem.name}`
      );
      setReduceKind(null);
      await load();
    } catch (err) {
      setReduceError(err instanceof Error ? err.message : 'Failed to update stock');
    } finally {
      setReduceBusy(false);
    }
  };

  const handleExport = () => {
    if (!data) return;
    downloadCsv(
      `stock-profit-${groupBy}-${range}.csv`,
      ['Period', 'Restocks', 'Sales Count', 'Stock Cost', 'Wastage Cost', 'Sales Revenue', 'Net Profit', 'Margin %'],
      data.periods.map((p) => [
        p.label,
        p.restockCount,
        p.saleCount,
        p.stockCost.toFixed(2),
        p.wastageCost.toFixed(2),
        p.salesRevenue.toFixed(2),
        p.profit.toFixed(2),
        p.marginPercent.toFixed(1),
      ])
    );
  };

  return (
    <div className="space-y-6">
      {/* Big Clear Action & Filter Bar */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['today', 'Today'],
                ['week', 'This Week'],
                ['month', 'This Month'],
                ['30d', '30 Days'],
                ['all', 'All Time'],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                variant={range === key ? 'default' : 'outline'}
                size="default"
                className="h-10 px-4"
                onClick={() => {
                  setRange(key);
                  if (key === 'today') setGroupBy('day');
                }}
              >
                {label}
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border p-1">
              {(
                [
                  ['day', 'Daily'],
                  ['week', 'Weekly'],
                  ['month', 'Monthly'],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  variant={groupBy === key ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-8 px-3 font-medium"
                  onClick={() => setGroupBy(key)}
                >
                  {label}
                </Button>
              ))}
            </div>

            <Button
              variant="outline"
              className="h-10 px-4"
              onClick={() => openReduce('usage')}
            >
              <Utensils className="size-4 mr-2" />
              Use Stock
            </Button>

            <Button
              variant="outline"
              className="h-10 px-4 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => openReduce('wastage')}
            >
              <PackageX className="size-4 mr-2" />
              Log Wastage
            </Button>

            <Button variant="outline" className="h-10 w-10 p-0" onClick={() => void load()} aria-label="Refresh">
              <RefreshCw className="size-4" />
            </Button>
            <Button
              variant="outline"
              className="h-10 w-10 p-0"
              onClick={handleExport}
              disabled={!data || data.periods.length === 0}
              aria-label="Export CSV"
            >
              <Download className="size-4" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div
          className="flex items-center gap-2 rounded-lg border bg-destructive/10 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          <AlertCircle className="size-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Big Visual Profit Equation */}
      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : (
        data && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] md:items-center">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Sales Revenue</CardTitle>
                <ShoppingBag className="size-5 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold tabular-nums">{fmt(data.summary.salesRevenue)}</div>
                <p className="text-sm text-muted-foreground mt-1">All completed sales</p>
              </CardContent>
            </Card>

            <div className="hidden md:flex items-center justify-center rounded-full border bg-muted p-2 text-muted-foreground">
              <Minus className="size-5" />
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Stock Cost</CardTitle>
                <Package className="size-5 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold tabular-nums">{fmt(data.summary.stockCost)}</div>
                <p className="text-sm text-muted-foreground mt-1">
                  On hand: {fmt(data.summary.stockWorth)}
                </p>
              </CardContent>
            </Card>

            <div className="hidden md:flex items-center justify-center rounded-full border bg-muted p-2 text-muted-foreground">
              <Minus className="size-5" />
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Wastage Cost</CardTitle>
                <PackageX className="size-5 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className={`text-3xl font-bold tabular-nums ${data.summary.wastageCost > 0 ? highlight.red : ''}`}>
                  {fmt(data.summary.wastageCost)}
                </div>
                <p className="text-sm text-muted-foreground mt-1">Spoiled / discarded stock</p>
              </CardContent>
            </Card>

            <div className="hidden md:flex items-center justify-center rounded-full border bg-muted p-2 text-muted-foreground">
              <Equal className="size-5" />
            </div>

            <Card className={data.summary.profit >= 0 ? 'border-emerald-200 bg-emerald-50/40' : 'border-red-200 bg-red-50/40'}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-semibold">Net Profit</CardTitle>
                {data.summary.profit >= 0 ? (
                  <TrendingUp className={`size-5 ${highlight.green}`} />
                ) : (
                  <TrendingDown className={`size-5 ${highlight.red}`} />
                )}
              </CardHeader>
              <CardContent>
                <div
                  className={`text-3xl font-bold tabular-nums ${
                    data.summary.profit >= 0 ? highlight.green : highlight.red
                  }`}
                >
                  {fmt(data.summary.profit)}
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  Profit margin: <span className="font-semibold text-foreground">{data.summary.marginPercent.toFixed(1)}%</span>
                </p>
              </CardContent>
            </Card>
          </div>
        )
      )}

      {/* Breakdown Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {groupBy === 'day' ? 'Daily' : groupBy === 'week' ? 'Weekly' : 'Monthly'} Profit Table
          </CardTitle>
          <CardDescription>
            Every row shows Sales minus Stock Cost minus Wastage so you can track profit at a glance.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="text-sm">
                <TableHead className="py-3.5 pl-6">Period</TableHead>
                <TableHead className="py-3.5 text-right">Sales</TableHead>
                <TableHead className="py-3.5 text-right">Stock Cost</TableHead>
                <TableHead className="py-3.5 text-right">Wastage</TableHead>
                <TableHead className="py-3.5 text-right">Net Profit</TableHead>
                <TableHead className="py-3.5 pr-6 text-right">Margin</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !data ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10">
                    <Skeleton className="h-7 w-56 mx-auto" />
                  </TableCell>
                </TableRow>
              ) : !data || data.periods.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-12 text-center text-muted-foreground text-base">
                    No stock or sales records in this period.
                  </TableCell>
                </TableRow>
              ) : (
                data.periods.map((row) => (
                  <TableRow key={row.period} className="text-base">
                    <TableCell className="py-4 pl-6 font-medium whitespace-nowrap">{row.label}</TableCell>
                    <TableCell className="py-4 text-right tabular-nums font-medium">{fmt(row.salesRevenue)}</TableCell>
                    <TableCell className="py-4 text-right tabular-nums">{fmt(row.stockCost)}</TableCell>
                    <TableCell
                      className={`py-4 text-right tabular-nums ${
                        row.wastageCost > 0 ? highlight.red : 'text-muted-foreground'
                      }`}
                    >
                      {fmt(row.wastageCost)}
                    </TableCell>
                    <TableCell
                      className={`py-4 text-right tabular-nums font-bold ${
                        row.profit >= 0 ? highlight.green : highlight.red
                      }`}
                    >
                      {fmt(row.profit)}
                    </TableCell>
                    <TableCell className="py-4 pr-6 text-right tabular-nums text-muted-foreground">
                      {row.salesRevenue > 0 ? `${row.marginPercent.toFixed(1)}%` : '—'}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Reduce Stock Dialog (Use Stock / Log Wastage) */}
      <Dialog open={!!reduceKind} onOpenChange={(o) => !o && !reduceBusy && setReduceKind(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl">
              {reduceKind === 'usage' ? 'Use Stock (Reduce Balance)' : 'Log Wastage'}
            </DialogTitle>
            <DialogDescription>
              {reduceKind === 'usage'
                ? 'Subtract stock used in the kitchen. This updates your on-hand balance right away.'
                : 'Subtract spoiled or discarded stock. Wastage cost is automatically deducted from Net Profit.'}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitReduce();
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="reduce-item">Stock item</Label>
              <Select value={reduceId} onValueChange={(v) => setReduceId(v ?? '')}>
                <SelectTrigger id="reduce-item" className="h-11 w-full">
                  <SelectValue placeholder="Pick an item" />
                </SelectTrigger>
                <SelectContent>
                  {ingredients.map((i) => (
                    <SelectItem key={i.id} value={String(i.id)}>
                      {i.name} — {i.balance} {i.unit} left
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="reduce-qty">
                Quantity{reduceItem ? ` (${reduceItem.unit})` : ''}
              </Label>
              <Input
                id="reduce-qty"
                type="number"
                step="0.01"
                min="0.01"
                className="h-11 text-lg tabular-nums"
                value={reduceQty}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setReduceQty(e.target.value)}
                placeholder="0"
              />
              {reduceItem && reduceQtyNum > 0 && (
                <p className="text-sm text-muted-foreground">
                  New balance:{' '}
                  <strong className={reduceItem.balance - reduceQtyNum < 0 ? highlight.red : 'text-foreground'}>
                    {(reduceItem.balance - reduceQtyNum).toFixed(2)} {reduceItem.unit}
                  </strong>
                  {reduceKind === 'wastage' && reduceEstCost > 0 && (
                    <>
                      {' · '}Cost: <strong className={highlight.red}>{fmt(reduceEstCost)}</strong>
                    </>
                  )}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="reduce-note">
                {reduceKind === 'wastage' ? 'Reason (required)' : 'Note (optional)'}
              </Label>
              <Input
                id="reduce-note"
                className="h-11"
                value={reduceNote}
                onChange={(e) => setReduceNote(e.target.value)}
                placeholder={reduceKind === 'wastage' ? 'e.g. Expired, spilled, burnt' : 'e.g. Morning prep'}
              />
            </div>
            {reduceError && (
              <p role="alert" className="text-sm text-destructive">
                {reduceError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" className="h-10" disabled={reduceBusy} onClick={() => setReduceKind(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={reduceKind === 'wastage' ? 'destructive' : 'default'}
                className="h-10 px-6"
                disabled={!canSubmitReduce || reduceBusy}
              >
                {reduceBusy
                  ? 'Saving...'
                  : reduceKind === 'usage'
                    ? 'Reduce Stock'
                    : 'Save Wastage'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
