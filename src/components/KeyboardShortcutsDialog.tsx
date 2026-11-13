import { useLocale } from '../i18n/LocaleContext';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Separator } from './ui/separator';

type ShortcutRow = { keys: string[]; label: string };

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-w-7 items-center justify-center rounded border bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
      {children}
    </kbd>
  );
}

function ShortcutRow({ keys, label }: ShortcutRow) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <span className="text-sm">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        {keys.map((k) => (
          <Kbd key={k}>{k}</Kbd>
        ))}
      </span>
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </p>
  );
}

export function KeyboardShortcutsDialog({
  open,
  onOpenChange,
  tillMode,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tillMode: boolean;
}) {
  const { t } = useLocale();

  const globalRows: ShortcutRow[] = [
    { keys: ['⌘K'], label: t('shell.shortcuts.palette') },
    { keys: ['F1', 'Alt N'], label: t('shell.shortcuts.newSale') },
    { keys: ['?'], label: t('shell.shortcuts.showShortcuts') },
  ];
  const tillRows: ShortcutRow[] = [
    { keys: ['F2'], label: t('shell.shortcuts.pay') },
    { keys: ['F4'], label: t('shell.shortcuts.holds') },
    { keys: ['F6'], label: t('shell.shortcuts.quickCash') },
    { keys: ['F8'], label: t('shell.shortcuts.clearCart') },
    { keys: ['/'], label: t('shell.shortcuts.focusSearch') },
    { keys: ['Esc'], label: t('shell.shortcuts.closePay') },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('shell.shortcuts')}</DialogTitle>
          <DialogDescription>{t('shell.shortcutsDesc')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col">
          <GroupLabel>{t('shell.shortcuts.global')}</GroupLabel>
          {globalRows.map((row) => (
            <ShortcutRow key={row.label} {...row} />
          ))}
          {tillMode && (
            <>
              <Separator className="my-3" />
              <GroupLabel>{t('shell.shortcuts.till')}</GroupLabel>
              {tillRows.map((row) => (
                <ShortcutRow key={row.label} {...row} />
              ))}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
