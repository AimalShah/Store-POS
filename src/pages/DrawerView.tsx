import { useLocale } from '../i18n/LocaleContext';
import { DrawerCount, DrawerHistory } from '../components/DrawerCount';
import { useEffect, useState, type ReactNode } from 'react';
import { api, DrawerBreakdown, DrawerSession, Settings } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../components/ui/table';
import { Badge } from '../components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../components/ui/dialog';
import { Separator } from '../components/ui/separator';
import { Skeleton } from '../components/ui/skeleton';
import { highlight } from '../lib/highlight';
import {
  AlertCircle,
  Banknote,
  Calculator,
  CreditCard,
  MinusCircle,
  ReceiptText,
  Smartphone,
  TrendingUp,
  Wallet,
} from 'lucide-react';

type Props = {
  settings: Settings | null;
  onDrawerChange: () => void;
};

type DrawerSummaryData = {
  totalSessions: number;
  totalFloat: number;
  totalClose: number;
  totalVariance: number;
  totalExpenses: number;
  totalCashSales: number;
  totalCardSales: number;
  totalMobileSales: number;
  totalSales: number;
};

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: ReactNode;
  tone?: string;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <span className="text-muted-foreground">{icon}</span>
      </CardHeader>
      <CardContent>
        <div className={`text-xl font-bold tabular-nums ${tone ?? ''}`}>{value}</div>
        {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
      </CardContent>
    </Card>
  );
}

export default function DrawerView({ settings, onDrawerChange }: Props) {
  const { t } = useLocale();
  const { hasRole } = useAuth();
  const [sessions, setSessions] = useState<DrawerSession[]>([]);
  const [summary, setSummary] = useState<DrawerSummaryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openDrawerDialog, setOpenDrawerDialog] = useState(false);
  const [floatAmount, setFloatAmount] = useState('');
  const [selectedSession, setSelectedSession] = useState<DrawerSession | null>(null);
  const [reportSession, setReportSession] = useState<DrawerSession | null>(null);
  const [expenseSession, setExpenseSession] = useState<DrawerSession | null>(null);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseReason, setExpenseReason] = useState('');
  const [expenseKey, setExpenseKey] = useState(() => crypto.randomUUID());
  const [expenseBusy, setExpenseBusy] = useState(false);
  const [expenseError, setExpenseError] = useState('');

  const symbol = settings?.symbol || 'Rs';
  const till = settings?.till || 1;

  const fmt = (n: number | null | undefined) => `${symbol} ${Number(n ?? 0).toFixed(2)}`;

  const loadSessions = async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, sum] = await Promise.all([
        api.getDrawerSessions({ status: undefined, till }),
        api.getDrawerSummary(till),
      ]);
      setSessions(list);
      setSummary(sum.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load drawer sessions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSessions();
  }, [till]);

  const handleOpenDrawer = async () => {
    const float = parseFloat(floatAmount) || 0;
    if (float < 0) return;

    setError(null);
    setLoading(true);
    try {
      await api.openDrawerSession({ floatAmount: float, till });
      setOpenDrawerDialog(false);
      setFloatAmount('');
      await loadSessions();
      onDrawerChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open drawer');
    } finally {
      setLoading(false);
    }
  };

  const handleRecordExpense = async () => {
    if (!expenseSession) return;
    const amt = Number(expenseAmount);
    if (!(amt > 0) || !expenseReason.trim()) return;
    setExpenseBusy(true);
    setExpenseError('');
    try {
      await api.recordDrawerMovement(expenseSession.id, {
        kind: 'expense',
        amount: amt,
        reason: expenseReason.trim(),
        key: expenseKey,
      });
      setExpenseSession(null);
      setExpenseAmount('');
      setExpenseReason('');
      setExpenseKey(crypto.randomUUID());
      await loadSessions();
      onDrawerChange();
    } catch (err) {
      setExpenseError(err instanceof Error ? err.message : 'Failed to record expense');
    } finally {
      setExpenseBusy(false);
    }
  };

  const sortedSessions = [...sessions].sort((a, b) => {
    if (a.status === 'open' && b.status !== 'open') return -1;
    if (b.status === 'open' && a.status !== 'open') return 1;
    const aTime = new Date(a.closedAt || a.openedAt).getTime();
    const bTime = new Date(b.closedAt || b.openedAt).getTime();
    if (bTime !== aTime) return bTime - aTime;
    return b.id - a.id;
  });

  const openSession = sortedSessions.find((s) => s.status === 'open') || null;
  const openBreakdown: DrawerBreakdown | null = openSession?.breakdown ?? null;

  const getStatusBadge = (status: string) => (
    <Badge variant={status === 'open' ? 'secondary' : 'outline'}>
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </Badge>
  );

  const formatDateTime = (iso: string) => new Date(iso).toLocaleString();

  const varianceText = (v: number | null) => {
    if (v == null) return 'Not counted yet';
    if (v === 0) return 'Exact';
    return v > 0 ? `${fmt(v)} missing` : `${fmt(Math.abs(v))} extra`;
  };

  const varianceClass = (v: number | null) => {
    if (v == null) return undefined;
    if (v > 0) return highlight.red;
    return highlight.green;
  };

  const isStaff = hasRole('Admin', 'Manager', 'Cashier');
  const isManager = hasRole('Admin', 'Manager');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Drawer Reconciliation</h1>
          <p className="text-muted-foreground">
            Track petty cash, cash sales, card, mobile, expenses, and totals separately.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {openSession && isStaff && (
            <Button
              variant="outline"
              onClick={() => {
                setExpenseError('');
                setExpenseAmount('');
                setExpenseReason('');
                setExpenseKey(crypto.randomUUID());
                setExpenseSession(openSession);
              }}
            >
              <MinusCircle className="size-4 mr-1.5" />
              Record Expense
            </Button>
          )}
          {openSession && (
            <Button onClick={() => setSelectedSession(openSession)}>
              <Calculator className="size-4 mr-1.5" />
              Close Drawer
            </Button>
          )}
          {!openSession && isStaff && (
            <Button onClick={() => setOpenDrawerDialog(true)}>Start Day — Open Drawer</Button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive flex items-center gap-2" role="alert">
          <AlertCircle className="size-4" />
          {error}
        </div>
      )}

      {/* KPI Cards */}
      {summary ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          <KpiCard
            label={openSession ? 'Expected in Drawer' : 'Total Closed Cash'}
            value={fmt(openSession ? openSession.runningBalance : summary.totalClose)}
            sub={openSession ? `Session #${openSession.id} open` : `${summary.totalSessions} closed sessions`}
            icon={<Wallet className="size-4" />}
          />
          <KpiCard
            label="Sales in Cash"
            value={fmt(summary.totalCashSales)}
            sub={openBreakdown ? `Now: ${fmt(openBreakdown.netCashSales)}` : 'All sessions (net)'}
            icon={<Banknote className="size-4" />}
          />
          <KpiCard
            label="Sales in Card"
            value={fmt(summary.totalCardSales)}
            sub={openBreakdown ? `Now: ${fmt(openBreakdown.cardSales)}` : 'Not in cash drawer'}
            icon={<CreditCard className="size-4" />}
          />
          <KpiCard
            label="Sales in Mobile"
            value={fmt(summary.totalMobileSales)}
            sub={openBreakdown ? `Now: ${fmt(openBreakdown.mobileSales)}` : 'JazzCash / Easypaisa'}
            icon={<Smartphone className="size-4" />}
          />
          <KpiCard
            label="Total Expenses"
            value={fmt(summary.totalExpenses)}
            sub={openBreakdown ? `Now: ${fmt(openBreakdown.expenses + openBreakdown.withdrawals)}` : 'Expenses + drops'}
            icon={<MinusCircle className="size-4" />}
            tone={summary.totalExpenses > 0 ? highlight.red : undefined}
          />
          <KpiCard
            label="Total Sales"
            value={fmt(summary.totalSales)}
            sub={openBreakdown ? `Now: ${fmt(openBreakdown.totalSales)}` : 'Cash + Card + Mobile'}
            icon={<TrendingUp className="size-4" />}
          />
        </div>
      ) : (
        loading && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
        )
      )}

      {/* Active Open Drawer Breakdown */}
      {openSession && openBreakdown && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Active Drawer — Session #{openSession.id} (Till #{till})</CardTitle>
                <CardDescription>
                  Opened by {openSession.userName || 'Unknown'} on {formatDateTime(openSession.openedAt)}
                </CardDescription>
              </div>
              {getStatusBadge(openSession.status)}
            </div>
          </CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2 text-sm">
              <div className="font-semibold">Physical Cash in Drawer</div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Petty Cash (Opening Float{openBreakdown.baseline > 0 ? ' + Legacy Baseline' : ''})
                </span>
                <span className="tabular-nums">{fmt(openBreakdown.pettyCash)}</span>
              </div>
              {openBreakdown.baseline > 0 && (
                <div className="flex justify-between text-xs text-muted-foreground pl-3">
                  <span>Float {fmt(openBreakdown.openingFloat)} · Baseline {fmt(openBreakdown.baseline)}</span>
                  <span>Legacy balance carried over</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">+ Sales in Cash</span>
                <span className="tabular-nums">{fmt(openBreakdown.cashSales)}</span>
              </div>
              {openBreakdown.cashRefunds > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">− Cash Refunds</span>
                  <span className={`tabular-nums ${highlight.red}`}>−{fmt(openBreakdown.cashRefunds)}</span>
                </div>
              )}
              {openBreakdown.deposits > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">+ Deposits</span>
                  <span className="tabular-nums">{fmt(openBreakdown.deposits)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">− Expenses</span>
                <span className={`tabular-nums ${openBreakdown.expenses > 0 ? highlight.red : ''}`}>
                  {openBreakdown.expenses > 0 ? '−' : ''}
                  {fmt(openBreakdown.expenses)}
                </span>
              </div>
              {openBreakdown.withdrawals > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">− Withdrawals (Safe Drops)</span>
                  <span className={`tabular-nums ${highlight.red}`}>−{fmt(openBreakdown.withdrawals)}</span>
                </div>
              )}
              <Separator />
              <div className="flex justify-between font-bold text-base">
                <span>Expected Cash in Drawer</span>
                <span className="tabular-nums">{fmt(openBreakdown.expectedCash)}</span>
              </div>
            </div>

            <div className="space-y-2 text-sm">
              <div className="font-semibold">Non-Cash & Total Sales</div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Sales in Card (not in drawer)</span>
                <span className="tabular-nums">{fmt(openBreakdown.cardSales)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Sales in Mobile (not in drawer)</span>
                <span className="tabular-nums">{fmt(openBreakdown.mobileSales)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Net Cash Sales</span>
                <span className="tabular-nums">{fmt(openBreakdown.netCashSales)}</span>
              </div>
              <Separator />
              <div className="flex justify-between font-bold text-base">
                <span>Total Sales (All Methods)</span>
                <span className="tabular-nums">{fmt(openBreakdown.totalSales)}</span>
              </div>
              <div className="flex justify-between text-xs text-muted-foreground pt-1">
                <span>Expected Total (Drawer Cash + Card + Mobile)</span>
                <span className="tabular-nums">{fmt(openBreakdown.expectedTotal)}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {sessions.length === 0 && !loading && (
        <EmptyState
          title="No drawer opened yet"
          description="Tap “Start Day” and enter the petty cash you put in the drawer."
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Drawer Sessions — Till #{till}</CardTitle>
          <CardDescription className="mt-1 text-xs text-muted-foreground">
            At closing, enter Petty Cash, Cash Sales, Expenses, Card, and Mobile separately. Extra = green, missing = red.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">{t('sales.h.serial')}</TableHead>
                <TableHead>Session</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Opened By</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Petty Cash</TableHead>
                <TableHead className="text-right">Cash Sales</TableHead>
                <TableHead className="text-right">Card</TableHead>
                <TableHead className="text-right">Mobile</TableHead>
                <TableHead className="text-right">Expenses</TableHead>
                <TableHead className="text-right">Expected</TableHead>
                <TableHead className="text-right">Counted</TableHead>
                <TableHead>Difference</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={14} className="text-center py-10 text-muted-foreground">
                    <Skeleton className="h-6 w-48 mx-auto" />
                  </TableCell>
                </TableRow>
              ) : (
                sortedSessions.map((session, index) => {
                  const b = session.breakdown;
                  const expTotal =
                    Math.max(b?.expenses ?? 0, session.countedExpenses ?? 0) + (b?.withdrawals ?? 0);
                  return (
                    <TableRow key={session.id}>
                      <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                      <TableCell className="font-mono text-sm">#{session.id}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        <div>{new Date(session.openedAt).toLocaleDateString()}</div>
                        <div className="text-muted-foreground">
                          {new Date(session.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {session.closedAt && (
                            <>
                              {' – '}
                              {new Date(session.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>{session.userName || 'Unknown'}</TableCell>
                      <TableCell>{getStatusBadge(session.status)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt(b?.pettyCash ?? session.floatAmount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt(b?.netCashSales ?? 0)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(b?.cardSales ?? 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(b?.mobileSales ?? 0)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${expTotal > 0 ? highlight.red : ''}`}>
                        {fmt(expTotal)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-medium">
                        {fmt(session.runningBalance)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-medium">
                        {session.countedCash != null ? (
                          <span className={highlight.blue}>{fmt(session.countedCash)}</span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell className="font-medium whitespace-nowrap">
                        {session.variance != null ? (
                          <span className={varianceClass(session.variance)}>
                            {varianceText(session.variance)}
                          </span>
                        ) : (
                          'Not counted yet'
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {session.status === 'open' && (
                            <Button variant="outline" size="sm" onClick={() => setSelectedSession(session)}>
                              <Calculator className="size-3.5 mr-1.5" />
                              Close
                            </Button>
                          )}
                          <Button variant="outline" size="sm" onClick={() => setReportSession(session)}>
                            <ReceiptText className="size-3.5 mr-1.5" />
                            Report
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Open Drawer Dialog */}
      <Dialog open={openDrawerDialog} onOpenChange={setOpenDrawerDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start the Day — Open Drawer</DialogTitle>
            <DialogDescription>
              Pick or enter the petty cash placed in the drawer.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!loading && floatAmount.trim()) void handleOpenDrawer();
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="float-amount">Petty cash at start ({symbol})</Label>
              <Input
                id="float-amount"
                type="number"
                step="0.01"
                min={0}
                className="h-11 text-lg tabular-nums"
                value={floatAmount}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setFloatAmount(e.target.value)}
                placeholder="0.00"
                autoFocus
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {[0, 500, 1000, 2000, 5000].map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant={floatAmount === String(preset) ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => setFloatAmount(String(preset))}
                >
                  {symbol} {preset}
                </Button>
              ))}
              {(() => {
                const lastClosed = sessions.find((s) => s.status === 'closed');
                if (!lastClosed) return null;
                const val = String(lastClosed.floatAmount);
                return (
                  <Button
                    type="button"
                    variant={floatAmount === val ? 'secondary' : 'outline'}
                    size="sm"
                    onClick={() => setFloatAmount(val)}
                  >
                    Last ({symbol} {lastClosed.floatAmount})
                  </Button>
                );
              })()}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenDrawerDialog(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading || !floatAmount.trim()}>
                {loading ? 'Opening...' : 'Open Drawer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Record Expense Dialog */}
      <Dialog open={!!expenseSession} onOpenChange={(open) => !open && !expenseBusy && setExpenseSession(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Expense — Session #{expenseSession?.id}</DialogTitle>
            <DialogDescription>
              Deduct cash paid out of the drawer for shop expenses.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="expense-amount">Amount ({symbol})</Label>
              <Input
                id="expense-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
                placeholder="0.00"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="expense-reason">Reason</Label>
              <Input
                id="expense-reason"
                value={expenseReason}
                onChange={(e) => setExpenseReason(e.target.value)}
                placeholder="e.g. Milk & ice, gas cylinder, packaging"
              />
            </div>
            {expenseError && (
              <p role="alert" className="text-sm text-destructive">
                {expenseError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={expenseBusy} onClick={() => setExpenseSession(null)}>
              Cancel
            </Button>
            <Button
              disabled={expenseBusy || !(Number(expenseAmount) > 0) || !expenseReason.trim()}
              onClick={handleRecordExpense}
            >
              {expenseBusy ? 'Saving...' : 'Save Expense'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {selectedSession && (
        <DrawerCount
          session={selectedSession}
          symbol={symbol}
          dismiss={() => setSelectedSession(null)}
          refresh={() => {
            void loadSessions();
            onDrawerChange();
          }}
        />
      )}

      {/* Session Report Dialog */}
      <Dialog open={!!reportSession} onOpenChange={(open) => !open && setReportSession(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Drawer Report — Session #{reportSession?.id}</DialogTitle>
            <DialogDescription>Reconciliation summary for this drawer session.</DialogDescription>
          </DialogHeader>
          {reportSession && (
            <div className="text-sm space-y-3">
              <div className="space-y-1">
                {(
                  [
                    ['Till', `#${reportSession.till}`],
                    ['Status', getStatusBadge(reportSession.status)],
                    ['Opened By', reportSession.userName || 'Unknown'],
                    ['Opened', formatDateTime(reportSession.openedAt)],
                    ['Closed', reportSession.closedAt ? formatDateTime(reportSession.closedAt) : '—'],
                  ] as [string, ReactNode][]
                ).map(([label, value]) => (
                  <div key={label} className="flex justify-between">
                    <span className="text-muted-foreground">{label}</span>
                    <span>{value}</span>
                  </div>
                ))}
              </div>

              {reportSession.breakdown && (
                <>
                  <Separator />
                  <div className="space-y-1">
                    <div className="font-semibold">Breakdown</div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Petty Cash</span>
                      <span className="tabular-nums">{fmt(reportSession.breakdown.pettyCash)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Sales in Cash (net)</span>
                      <span className="tabular-nums">{fmt(reportSession.breakdown.netCashSales)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Sales in Card</span>
                      <span className="tabular-nums">{fmt(reportSession.breakdown.cardSales)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Sales in Mobile</span>
                      <span className="tabular-nums">{fmt(reportSession.breakdown.mobileSales)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Expenses</span>
                      <span className="tabular-nums">{fmt(reportSession.breakdown.expenses)}</span>
                    </div>
                    {reportSession.breakdown.withdrawals > 0 && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Safe Withdrawals</span>
                        <span className="tabular-nums">{fmt(reportSession.breakdown.withdrawals)}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-medium pt-1">
                      <span>Total Sales</span>
                      <span className="tabular-nums">{fmt(reportSession.breakdown.totalSales)}</span>
                    </div>
                  </div>
                </>
              )}

              <Separator />
              <div className="space-y-1">
                <div className="font-semibold">Counted at Close</div>
                {reportSession.countedPettyCash != null && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Petty Cash Counted</span>
                    <span className="tabular-nums">{fmt(reportSession.countedPettyCash)}</span>
                  </div>
                )}
                {reportSession.countedCashSales != null && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cash Sales Counted</span>
                    <span className="tabular-nums">{fmt(reportSession.countedCashSales)}</span>
                  </div>
                )}
                {reportSession.countedExpenses != null && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Expenses Entered</span>
                    <span className="tabular-nums">{fmt(reportSession.countedExpenses)}</span>
                  </div>
                )}
                {reportSession.countedCard != null && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Card Counted</span>
                    <span className="tabular-nums">{fmt(reportSession.countedCard)}</span>
                  </div>
                )}
                {reportSession.countedMobile != null && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Mobile Counted</span>
                    <span className="tabular-nums">{fmt(reportSession.countedMobile)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Cash Counted</span>
                  <span className="tabular-nums">
                    {reportSession.countedCash != null ? fmt(reportSession.countedCash) : '—'}
                  </span>
                </div>
                <div className="flex justify-between font-medium">
                  <span className="text-muted-foreground">Difference</span>
                  <span className={varianceClass(reportSession.variance)}>
                    {varianceText(reportSession.variance)}
                  </span>
                </div>
              </div>

              <DrawerHistory
                session={reportSession}
                symbol={symbol}
                manager={isManager}
                staff={isStaff}
                refresh={() => {
                  setReportSession(null);
                  void loadSessions();
                  onDrawerChange();
                }}
              />
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setReportSession(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
