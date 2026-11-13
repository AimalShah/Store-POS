import { useCallback, useEffect, useRef, useState } from 'react';
import { FileUp, Download } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api/client';
import { useLocale } from '../i18n/LocaleContext';
import { MENU_CSV_TEMPLATE, parseMenuCsv, type MenuCsvRow } from '../lib/csv';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { ScrollArea } from './ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

type Mode = 'skip' | 'update';
type Preview = Awaited<ReturnType<typeof api.importProducts>>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => Promise<void>;
}

export default function MenuImportDialog({ open, onOpenChange, onImported }: Props) {
  const { t } = useLocale();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<MenuCsvRow[]>([]);
  const [mode, setMode] = useState<Mode>('skip');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) return;
    setFileName('');
    setRows([]);
    setMode('skip');
    setPreview(null);
    setError(null);
    setBusy(false);
  }, [open]);

  const runPreview = useCallback(
    async (nextRows: MenuCsvRow[], nextMode: Mode) => {
      if (!nextRows.length) {
        setPreview(null);
        return;
      }
      setBusy(true);
      setError(null);
      try {
        setPreview(await api.importProducts({ rows: nextRows, mode: nextMode, dryRun: true }));
      } catch (err) {
        setPreview(null);
        setError(err instanceof Error ? err.message : t('catalog.importBadFile'));
      } finally {
        setBusy(false);
      }
    },
    [t]
  );

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseMenuCsv(await file.text());
    setFileName(file.name);
    if (parsed.error || !parsed.rows.length) {
      setRows([]);
      setPreview(null);
      setError(t('catalog.importBadFile'));
      return;
    }
    setRows(parsed.rows);
    await runPreview(parsed.rows, mode);
  };

  const changeMode = (value: string | null) => {
    const next = value === 'update' ? 'update' : 'skip';
    setMode(next);
    void runPreview(rows, next);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.importProducts({ rows, mode });
      toast.success(
        t('catalog.importDone', { created: res.created, updated: res.updated, skipped: res.skipped })
      );
      await onImported();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('catalog.importBadFile'));
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([MENU_CSV_TEMPLATE], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'menu-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const importable = preview ? preview.created + preview.updated : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('catalog.importTitle')}</DialogTitle>
          <DialogDescription>{t('catalog.importHint')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}>
              <FileUp className="size-4" />
              {t('catalog.importChoose')}
            </Button>
            <Button variant="ghost" onClick={downloadTemplate}>
              <Download className="size-4" />
              {t('catalog.importTemplate')}
            </Button>
            {fileName && <span className="truncate text-sm text-muted-foreground">{fileName}</span>}
          </div>

          <div className="space-y-2">
            <Label>{t('catalog.importDuplicates')}</Label>
            <Select value={mode} onValueChange={changeMode} disabled={busy}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="skip">{t('catalog.importSkip')}</SelectItem>
                <SelectItem value="update">{t('catalog.importUpdate')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {preview && (
            <div className="space-y-2 text-sm">
              <p className="font-medium">
                {t('catalog.importPreview', {
                  created: preview.created,
                  updated: preview.updated,
                  skipped: preview.skipped,
                  sections: preview.sectionsCreated,
                })}
              </p>
              {preview.invalid > 0 && (
                <div className="rounded-md bg-destructive/10 p-3 text-destructive">
                  <p className="mb-1 font-medium">{t('catalog.importInvalid', { count: preview.invalid })}</p>
                  <ScrollArea className="max-h-32">
                    <ul className="space-y-0.5">
                      {preview.errors.map((e) => (
                        <li key={`${e.line}-${e.message}`}>
                          {t('catalog.importLine', { line: e.line, message: e.message })}
                        </li>
                      ))}
                    </ul>
                  </ScrollArea>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button onClick={() => void confirm()} disabled={busy || importable === 0}>
            {t('catalog.importConfirm', { count: importable })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
