import { useState, useEffect } from 'react';
import { api, DrawerBreakdown, DrawerSession } from '../api/client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Badge } from './ui/badge';
import { Checkbox } from './ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from './ui/dialog';
import { Skeleton } from './ui/skeleton';
import { Separator } from './ui/separator';
import { highlight } from '../lib/highlight';
import { Calculator, CheckCircle2, AlertTriangle, RotateCcw } from 'lucide-react';

type Props = { session: DrawerSession; symbol: string; dismiss: () => void; refresh: () => void };
type Entry = {
  id: number;
  kind: string;
  amount: number;
  reason: string;
  staff: string;
  created_at: string;
  ref_number?: string;
};

const isMoneyInput = (v: string) => v === '' || /^\d+(\.\d{1,2})?$/.test(v);
const toNum = (v: string) => (v.trim() === '' ? 0 : Number(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

const DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10];
const QUICK_REASONS = [
  'Rounding difference',
  'Unrecorded expense',
  'Card batch pending',
  'Small change short',
];

function DiffBadge({ diff, symbol }: { diff: number; symbol: string }) {
  const d = round2(diff);
  if (d === 0) return <span className={highlight.green}>Exact</span>;
  return (
    <span className={d < 0 ? highlight.red : highlight.green}>
      {symbol} {Math.abs(d).toFixed(2)} {d < 0 ? 'short' : 'extra'}
    </span>
  );
}

export function DrawerCount({ session, symbol, dismiss, refresh }: Props) {
  const [breakdown, setBreakdown] = useState<DrawerBreakdown | null>(null);
  const [pettyInput, setPettyInput] = useState('');
  const [cashSalesInput, setCashSalesInput] = useState('');
  const [expensesInput, setExpensesInput] = useState('');
  const [cardInput, setCardInput] = useState('');
  const [mobileInput, setMobileInput] = useState('');
  const [reason, setReason] = useState('');
  const [zero, setZero] = useState(false);
  const [showDenoms, setShowDenoms] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fillExpected = (b: DrawerBreakdown) => {
    setPettyInput(String(b.pettyCash));
    setCashSalesInput(String(Math.max(0, round2(b.expectedCash - b.pettyCash))));
    setExpensesInput(String(b.expenses));
    setCardInput(String(b.cardSales));
    setMobileInput(String(b.mobileSales));
    setZero(false);
    setReason('');
    setDenomCounts({});
  };

  useEffect(() => {
    api
      .getDrawerSessions({ till: session.till, status: 'open' })
      .then((list) => {
        const active = list.find((s) => s.id === session.id);
        if (!active) {
          setError('This session has closed.');
          return;
        }
        if (!active.breakdown) {
          setError('Please restart Store POS so the server loads the updated drawer breakdown.');
          return;
        }
        setBreakdown(active.breakdown);
        fillExpected(active.breakdown);
      })
      .catch((e) => setError((e as Error).message));
  }, [session.id, session.till]);

  const applyDenomSum = (nextCounts: Record<number, string>) => {
    if (!breakdown) return;
    const totalPhysical = DENOMINATIONS.reduce(
      (sum, d) => sum + d * Math.max(0, parseInt(nextCounts[d] || '0', 10) || 0),
      0
    );
    const petty = toNum(pettyInput);
    const cashSales = Math.max(0, round2(totalPhysical - petty));
    setCashSalesInput(String(cashSales));
    setZero(totalPhysical === 0);
  };

  const denomTotal = DENOMINATIONS.reduce(
    (sum, d) => sum + d * Math.max(0, parseInt(denomCounts[d] || '0', 10) || 0),
    0
  );

  const inputsValid =
    [pettyInput, cashSalesInput, expensesInput, cardInput, mobileInput].every(isMoneyInput) &&
    pettyInput.trim() !== '' &&
    cashSalesInput.trim() !== '';

  const countedPetty = toNum(pettyInput);
  const countedCashSales = toNum(cashSalesInput);
  const countedExpenses = toNum(expensesInput);
  const countedCard = toNum(cardInput);
  const countedMobile = toNum(mobileInput);

  const countedCashTotal = round2(countedPetty + countedCashSales);
  const countedGrandTotal = round2(countedCashTotal + countedCard + countedMobile);

  const extraExpense = breakdown ? Math.max(0, round2(countedExpenses - breakdown.expenses)) : 0;
  const expectedCash = breakdown ? round2(breakdown.expectedCash - extraExpense) : 0;
  const expectedCashSales = breakdown ? Math.max(0, round2(expectedCash - breakdown.pettyCash)) : 0;
  const expectedCard = breakdown?.cardSales ?? 0;
  const expectedMobile = breakdown?.mobileSales ?? 0;
  const expectedGrandTotal = round2(expectedCash + expectedCard + expectedMobile);

  const cashDiff = round2(countedCashTotal - expectedCash);
  const cardDiff = round2(countedCard - expectedCard);
  const mobileDiff = round2(countedMobile - expectedMobile);
  const hasAnyVariance = cashDiff !== 0 || cardDiff !== 0 || mobileDiff !== 0;

  const canClose =
    !!breakdown &&
    !busy &&
    inputsValid &&
    (countedCashTotal > 0 || zero) &&
    (!hasAnyVariance || reason.trim().length > 0);

  async function close() {
    if (!canClose || !breakdown) return;
    setBusy(true);
    setError('');
    try {
      await api.closeDrawerSession(session.id, {
        countedCash: countedCashTotal,
        expectedCash: breakdown.expectedCash,
        countedPettyCash: countedPetty,
        countedCashSales: countedCashSales,
        countedExpenses: countedExpenses,
        countedCard: countedCard,
        countedMobile: countedMobile,
        reason: reason.trim(),
        confirmZero: zero,
      });
      dismiss();
      refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && dismiss()}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Close drawer · Till {session.till}</DialogTitle>
          <DialogDescription>
            Confirm each amount below. Click any box to replace it, or use the note counter.
          </DialogDescription>
        </DialogHeader>

        {!breakdown && !error && (
          <div className="space-y-3">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        )}

        {breakdown && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void close();
            }}
          >
            {/* Quick toolbar */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fillExpected(breakdown)}
              >
                <RotateCcw className="size-3.5 mr-1.5" />
                Match Expected
              </Button>
              <Button
                type="button"
                variant={showDenoms ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setShowDenoms((v) => !v)}
              >
                <Calculator className="size-3.5 mr-1.5" />
                {showDenoms ? 'Hide Note Counter' : 'Count Notes'}
              </Button>
              <div className="ml-auto">
                {inputsValid &&
                  (hasAnyVariance ? (
                    <Badge variant="destructive" className="gap-1">
                      <AlertTriangle className="size-3" />
                      Difference found
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="gap-1">
                      <CheckCircle2 className="size-3" />
                      All matched
                    </Badge>
                  ))}
              </div>
            </div>

            {/* Optional Note Counter */}
            {showDenoms && (
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Cash Note Counter</span>
                  <span className="tabular-nums font-medium text-foreground">
                    Counted: {symbol} {denomTotal.toFixed(2)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {DENOMINATIONS.map((d) => (
                    <div key={d} className="flex items-center gap-1.5">
                      <Label htmlFor={`denom-${d}`} className="w-12 text-xs tabular-nums text-muted-foreground">
                        {d} ×
                      </Label>
                      <Input
                        id={`denom-${d}`}
                        inputMode="numeric"
                        placeholder="0"
                        className="h-8 text-right tabular-nums"
                        value={denomCounts[d] || ''}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, '');
                          const next = { ...denomCounts, [d]: val };
                          setDenomCounts(next);
                          applyDenomSum(next);
                        }}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Automatically fills <strong>Sales in Cash</strong> = counted total − petty cash.
                </p>
              </div>
            )}

            {/* Split inputs */}
            <div className="grid grid-cols-[1fr_auto_136px_auto] items-center gap-x-3 gap-y-2.5 text-sm">
              <span className="font-medium text-muted-foreground">Item</span>
              <span className="text-right font-medium text-muted-foreground">Expected</span>
              <span className="text-right font-medium text-muted-foreground">Counted ({symbol})</span>
              <span className="text-right font-medium text-muted-foreground w-24">Diff</span>

              <Label htmlFor="close-petty">Petty Cash (Float)</Label>
              <span className="text-right tabular-nums text-muted-foreground">
                {symbol} {breakdown.pettyCash.toFixed(2)}
              </span>
              <Input
                id="close-petty"
                inputMode="decimal"
                className="h-10 text-right tabular-nums"
                value={pettyInput}
                autoFocus
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setPettyInput(e.target.value);
                  setZero(false);
                }}
              />
              <span className="text-right tabular-nums text-xs">
                <DiffBadge diff={countedPetty - breakdown.pettyCash} symbol={symbol} />
              </span>

              <Label htmlFor="close-cash-sales">Sales in Cash</Label>
              <span className="text-right tabular-nums text-muted-foreground">
                {symbol} {expectedCashSales.toFixed(2)}
              </span>
              <Input
                id="close-cash-sales"
                inputMode="decimal"
                className="h-10 text-right tabular-nums"
                value={cashSalesInput}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setCashSalesInput(e.target.value);
                  setZero(false);
                }}
              />
              <span className="text-right tabular-nums text-xs">
                <DiffBadge diff={countedCashSales - expectedCashSales} symbol={symbol} />
              </span>

              <Label htmlFor="close-expenses">Expenses (Paid Out)</Label>
              <span className="text-right tabular-nums text-muted-foreground">
                {symbol} {breakdown.expenses.toFixed(2)}
              </span>
              <Input
                id="close-expenses"
                inputMode="decimal"
                className="h-10 text-right tabular-nums"
                value={expensesInput}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setExpensesInput(e.target.value)}
              />
              <span className="text-right tabular-nums text-xs text-muted-foreground">
                {extraExpense > 0 ? (
                  <span className={highlight.red}>−{symbol} {extraExpense.toFixed(2)}</span>
                ) : (
                  'Logged'
                )}
              </span>

              <Label htmlFor="close-card">Sales in Card</Label>
              <span className="text-right tabular-nums text-muted-foreground">
                {symbol} {expectedCard.toFixed(2)}
              </span>
              <Input
                id="close-card"
                inputMode="decimal"
                className="h-10 text-right tabular-nums"
                value={cardInput}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setCardInput(e.target.value)}
              />
              <span className="text-right tabular-nums text-xs">
                <DiffBadge diff={cardDiff} symbol={symbol} />
              </span>

              <Label htmlFor="close-mobile">Sales in Mobile</Label>
              <span className="text-right tabular-nums text-muted-foreground">
                {symbol} {expectedMobile.toFixed(2)}
              </span>
              <Input
                id="close-mobile"
                inputMode="decimal"
                className="h-10 text-right tabular-nums"
                value={mobileInput}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setMobileInput(e.target.value)}
              />
              <span className="text-right tabular-nums text-xs">
                <DiffBadge diff={mobileDiff} symbol={symbol} />
              </span>
            </div>

            <Separator />

            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between font-medium">
                <span>Total Cash in Drawer (Petty + Cash Sales)</span>
                <span className="tabular-nums">
                  {symbol} {countedCashTotal.toFixed(2)} / {symbol} {expectedCash.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Cash Variance</span>
                <span aria-live="polite" className="font-medium tabular-nums">
                  <DiffBadge diff={cashDiff} symbol={symbol} />
                </span>
              </div>
              <div className="flex justify-between font-semibold pt-1">
                <span>Grand Total (Cash + Card + Mobile)</span>
                <span className="tabular-nums">
                  {symbol} {countedGrandTotal.toFixed(2)} / {symbol} {expectedGrandTotal.toFixed(2)}
                </span>
              </div>
            </div>

            {countedCashTotal === 0 && inputsValid && (
              <Label className="flex items-center gap-2">
                <Checkbox checked={zero} onCheckedChange={(v) => setZero(!!v)} />
                I confirm the cash drawer is empty
              </Label>
            )}

            {hasAnyVariance && inputsValid && (
              <div className="space-y-2">
                <Label htmlFor="close-reason">Reason for difference</Label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REASONS.map((r) => (
                    <Button
                      key={r}
                      type="button"
                      variant={reason === r ? 'secondary' : 'outline'}
                      size="sm"
                      onClick={() => setReason(r)}
                    >
                      {r}
                    </Button>
                  ))}
                </div>
                <Input
                  id="close-reason"
                  placeholder="Or type a custom reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canClose}>
                {busy ? 'Closing...' : 'Close Drawer'}
              </Button>
            </DialogFooter>
          </form>
        )}

        {!breakdown && error && (
          <>
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={dismiss}>
                Close
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DrawerHistory({
  session,
  symbol,
  refresh,
  manager,
  staff = false,
}: Omit<Props, 'dismiss'> & { manager: boolean; staff?: boolean }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .request<Entry[]>('/drawer/' + session.id + '/events')
      .then(setEntries)
      .catch((e) => setError((e as Error).message));
  }, [session.id]);

  async function record(kind: 'expense' | 'deposit' | 'withdrawal') {
    setBusy(true);
    setError('');
    try {
      await api.recordDrawerMovement(session.id, {
        kind,
        amount: Number(amount),
        reason,
        key,
      });
      setAmount('');
      setReason('');
      setKey(crypto.randomUUID());
      refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Separator />
      <strong>
        Expected cash {symbol} {session.runningBalance.toFixed(2)}
      </strong>
      {(manager || staff) && session.status === 'open' && (
        <div className="space-y-2">
          <Input
            aria-label="Movement amount"
            type="number"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={`Amount (${symbol})`}
          />
          <Input
            aria-label="Movement reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (e.g. Milk & ice, gas cylinder)"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy || !reason.trim() || !(Number(amount) > 0)}
              onClick={() => record('expense')}
            >
              Record Expense
            </Button>
            {manager &&
              (['deposit', 'withdrawal'] as const).map((k) => (
                <Button
                  key={k}
                  variant="outline"
                  disabled={busy || !reason.trim() || !(Number(amount) > 0)}
                  onClick={() => record(k)}
                >
                  {k === 'deposit' ? 'Deposit' : 'Withdrawal'}
                </Button>
              ))}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="max-h-60 overflow-y-auto divide-y">
        {entries.map((e) => (
          <div key={e.id} className="py-2 text-sm">
            <div className="flex justify-between">
              <strong className="capitalize">
                {e.kind} {e.ref_number}
              </strong>
              {e.amount !== 0 && (
                <span className={e.amount < 0 ? highlight.red : undefined}>
                  {e.amount < 0 ? '−' : '+'}
                  {symbol} {(Math.abs(e.amount) / 100).toFixed(2)}
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              {e.staff} · {new Date(e.created_at).toLocaleString()} {e.reason && ' · ' + e.reason}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
