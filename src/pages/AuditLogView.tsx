import { useLocale } from '../i18n/LocaleContext';
import { useEffect, useState } from 'react';
import { api, AuditLog, AuditLogResponse, User } from '../api/client';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../components/ui/table';
import { Badge } from '../components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '../components/ui/dialog';
import { Skeleton } from '../components/ui/skeleton';
import { ChevronRight, Loader2 } from 'lucide-react';

type Props = {
  canSettings: boolean;
};

export default function AuditLogView({ canSettings }: Props) {
  const { t } = useLocale();
  const [selected, setSelected] = useState<AuditLog | null>(null);
  const [users, setUsers] = useState<User[]>([]);

  useEffect(() => {
    if (!canSettings) return;
    api
      .getUsers()
      .then((list) => setUsers(list))
      .catch(() => setUsers([]));
  }, [canSettings]);

  if (!canSettings) {
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="py-12 text-center">
            <div className="text-destructive">Access denied. Requires the Admin role.</div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const [filters, setFilters] = useState({
    userId: '',
    entityType: '',
    startDate: '',
    endDate: '',
  });

  const entityTypes = [
    'transaction',
    'product',
    'customer',
    'user',
    'settings',
    'category',
    'shift',
    'drawer_session',
    'ingredient',
    'stock_entry',
  ];

  const loadLogs = async (pageNum = 0) => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string | number> = {
        limit: pageSize,
        offset: pageNum * pageSize,
      };
      if (filters.userId) params.userId = parseInt(filters.userId, 10);
      if (filters.entityType) params.entityType = filters.entityType;
      if (filters.startDate) params.startDate = filters.startDate;
      if (filters.endDate) params.endDate = filters.endDate;

      const res: AuditLogResponse = await api.getAuditLog(params);
      setLogs(res.logs);
      setTotal(res.total);
      setPage(pageNum);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLogs(0);
  }, [filters]);

  const handleFilterChange = (key: keyof typeof filters, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(0);
  };

  const getActionBadge = (action: string) => {
    switch (action) {
      case 'create':
        return <Badge variant="secondary">Created</Badge>;
      case 'update':
        return <Badge variant="default">Updated</Badge>;
      case 'delete':
        return <Badge variant="destructive">Deleted</Badge>;
      case 'void':
        return <Badge variant="outline">Voided</Badge>;
      default:
        return <Badge variant="outline">{action}</Badge>;
    }
  };

  const getEntityLabel = (entityType: string) => {
    const labels: Record<string, string> = {
      transaction: 'Transaction',
      product: 'Product',
      customer: 'Customer',
      user: 'User',
      settings: 'Settings',
      category: 'Category',
      shift: 'Shift',
      drawer_session: 'Drawer Session',
      ingredient: 'Ingredient',
      stock_entry: 'Stock entry',
    };
    return labels[entityType] || entityType;
  };

  const totalPages = Math.ceil(total / pageSize);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Audit Log</h1>
          <p className="text-muted-foreground">
            Select an entry to see what changed and how it affected the drawer.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>Filter audit log by user, entity type, and date range</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="filter-user">User</Label>
              <Select value={filters.userId} onValueChange={(v) => handleFilterChange('userId', v || '')}>
                <SelectTrigger id="filter-user">
                  <SelectValue placeholder="All users" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All users</SelectItem>
                  {users.map((u) => (
                    <SelectItem key={u.id} value={String(u.id)}>
                      {u.fullname}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="filter-entity">Entity Type</Label>
              <Select
                value={filters.entityType}
                onValueChange={(v) => handleFilterChange('entityType', v || '')}
              >
                <SelectTrigger id="filter-entity">
                  <SelectValue placeholder="All types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All types</SelectItem>
                  {entityTypes.map((t) => (
                    <SelectItem key={t} value={t}>
                      {getEntityLabel(t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="filter-start">From Date</Label>
              <Input
                id="filter-start"
                type="date"
                value={filters.startDate}
                onChange={(e) => handleFilterChange('startDate', e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="filter-end">To Date</Label>
              <Input
                id="filter-end"
                type="date"
                value={filters.endDate}
                onChange={(e) => handleFilterChange('endDate', e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => setFilters({ userId: '', entityType: '', startDate: '', endDate: '' })}
            >
              Clear Filters
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Audit Log ({total} total)</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {error && <div className="p-4 text-destructive text-sm">{error}</div>}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">{t('sales.h.serial')}</TableHead>
                <TableHead className="w-40">Date / Time</TableHead>
                <TableHead>User</TableHead>
                <TableHead className="w-28">Action</TableHead>
                <TableHead>Entity</TableHead>
                <TableHead className="w-32">Entity ID</TableHead>
                <TableHead>What happened</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 text-muted-foreground">
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 className="size-4 animate-spin" />
                      Loading...
                    </div>
                  </TableCell>
                </TableRow>
              ) : logs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 text-muted-foreground">
                    No audit log entries found
                  </TableCell>
                </TableRow>
              ) : (
                logs.map((log, index) => (
                  <TableRow
                    key={log.id}
                    className="cursor-pointer hover:bg-muted"
                    onClick={() => setSelected(log)}
                  >
                    <TableCell className="tabular-nums text-muted-foreground">{page * pageSize + index + 1}</TableCell>
                    <TableCell className="text-sm">{new Date(log.createdAt).toLocaleString()}</TableCell>
                    <TableCell className="font-medium">{log.userName || '—'}</TableCell>
                    <TableCell>{getActionBadge(log.action)}</TableCell>
                    <TableCell>{getEntityLabel(log.entityType)}</TableCell>
                    <TableCell className="font-mono text-sm">{log.entityId ?? '—'}</TableCell>
                    <TableCell className="text-sm text-muted-foreground max-w-md whitespace-normal break-words">
                      <div className="flex items-center justify-between gap-3">
                        {log.description}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`View details for audit entry ${log.id}`}
                          aria-haspopup="dialog"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelected(log);
                          }}
                        >
                          <ChevronRight />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t">
              <div className="text-sm text-muted-foreground">
                Page {page + 1} of {totalPages}
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadLogs(page - 1)}
                  disabled={page === 0 || loading}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadLogs(page + 1)}
                  disabled={page >= totalPages - 1 || loading}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      {selected && (
        <AuditDialog
          log={selected}
          entity={getEntityLabel(selected.entityType)}
          close={() => setSelected(null)}
        />
      )}
    </div>
  );
}

type Details = {
  facts: { label: string; value: string }[];
  changes: { label: string; before: string; after: string }[];
  items: { name: string; quantity: string; price: string; options: string[] }[];
  payments: { method: string; amount: string; tendered?: string }[];
};

function AuditDialog({ log, entity, close }: { log: AuditLog; entity: string; close: () => void }) {
  const [details, setDetails] = useState<Details>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api
      .request<Details>('/audit-log/' + log.id, { signal: controller.signal })
      .then(setDetails)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [log.id, attempt]);

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Audit entry #{log.id}</DialogTitle>
          <DialogDescription>
            {new Date(log.createdAt).toLocaleString()} · {log.userName || 'Unknown staff'} (#{log.userId})
          </DialogDescription>
        </DialogHeader>
        <Card size="sm">
          <CardContent className="space-y-2">
            <div className="flex items-center gap-2">
              <Badge className="capitalize">{log.action}</Badge>
              {entity} #{log.entityId}
            </div>
            <p className="break-words">{log.description}</p>
          </CardContent>
        </Card>
        {error ? (
          <div role="alert">
            {error}{' '}
            <Button
              variant="outline"
              onClick={() => {
                setError('');
                retry((n) => n + 1);
              }}
            >
              Retry
            </Button>
          </div>
        ) : !details ? (
          <Skeleton className="h-32" />
        ) : (
          <>
            {details.changes.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Field</TableHead>
                    <TableHead>Before</TableHead>
                    <TableHead>After</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {details.changes.map((c) => (
                    <TableRow key={c.label}>
                      <TableCell>{c.label}</TableCell>
                      <TableCell className="whitespace-normal break-words">{c.before}</TableCell>
                      <TableCell className="whitespace-normal break-words font-medium">{c.after}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {details.facts.length > 0 && (
              <dl className="divide-y text-sm">
                {details.facts.map((f) => (
                  <div key={f.label} className="flex justify-between gap-4 py-2">
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd className="min-w-0 text-right whitespace-pre-wrap break-words font-medium">
                      {f.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {details.items.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {details.items.map((item, index) => (
                    <TableRow key={index}>
                      <TableCell className="whitespace-normal break-words">
                        {item.name}
                        <div className="text-muted-foreground">{item.options.join(' · ')}</div>
                      </TableCell>
                      <TableCell>{item.quantity}</TableCell>
                      <TableCell className="text-right">{item.price}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {details.payments.length > 0 && (
              <Card size="sm">
                <CardHeader>
                  <CardTitle>Original payment</CardTitle>
                </CardHeader>
                <CardContent>
                  {details.payments.map((payment, index) => (
                    <div key={index} className="flex justify-between gap-2">
                      <span>
                        {payment.method}
                        {payment.tendered && ' · Received ' + payment.tendered}
                      </span>
                      <strong>{payment.amount}</strong>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
            {!details.facts.length &&
              !details.changes.length &&
              !details.items.length &&
              !details.payments.length && (
                <p className="text-sm text-muted-foreground">No additional details were recorded.</p>
              )}
          </>
        )}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
