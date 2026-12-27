"use client";

import {
  useLegacyTable as useTable,
  legacyCreateColumnHelper as createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
} from "@tanstack/react-table/legacy";
import { flexRender } from "@tanstack/react-table";
import {
  SortingState,
  ColumnFiltersState,
  ColumnVisibilityState,
  PaginationState,
  RowSelectionState,
} from "@tanstack/table-core";
import { ChevronDown, ChevronUp, ChevronLeft, ChevronRight, MoreHorizontal, Search, Download, Columns3, X, Loader2 } from "lucide-react";
import { useMemo, useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocale } from "@/i18n/LocaleContext";

import type { TableFeatures, RowData, CellData } from '@tanstack/table-core';
declare module '@tanstack/table-core' {
  interface ColumnMeta<TFeatures extends TableFeatures,TData extends RowData,TValue extends CellData> {
    align?: 'left' | 'center' | 'right';
    className?: string;
    headerClassName?: string;
  }
}

export interface ColumnDef<TData> {
  id: string;
  header: string;
  accessorKey?: keyof TData;
  cell?: (info: { getValue: () => unknown; row: { original: TData } }) => React.ReactNode;
  enableSorting?: boolean;
  enableFiltering?: boolean;
  filterFn?: (row: TData, columnId: string, value: unknown) => boolean;
  meta?: {
    align?: "left" | "center" | "right";
    className?: string;
    headerClassName?: string;
  };
}

interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  keyField: keyof TData | ((row: TData) => string);
  searchKey?: string;
  searchPlaceholder?: string;
  pageSize?: number;
  rowNumberHeader?: string;
  showSearch?: boolean;
  showPagination?: boolean;
  showColumnVisibility?: boolean;
  showRowSelection?: boolean;
  onRowSelect?: (selectedIds: string[]) => void;
  selectedIds?: string[];
  loading?: boolean;
  emptyMessage?: string;
  className?: string;
  dateRangeFilter?: { start: string; end: string } | null;
  onDateRangeChange?: (range: { start: string; end: string } | null) => void;
  dateRangePlaceholder?: string;
  additionalFilters?: React.ReactNode;
  toolbar?: React.ReactNode;
  summary?: React.ReactNode;
  bordered?: boolean;
}

export function DataTable<TData extends Record<string, unknown>>({
  columns: userColumns,
  data,
  keyField,
  searchKey,
  searchPlaceholder,
  pageSize: initialPageSize = 12,
  rowNumberHeader,
  showSearch = true,
  showPagination = true,
  showColumnVisibility = true,
  showRowSelection = false,
  onRowSelect,
  selectedIds = [],
  loading = false,
  emptyMessage,
  className = "",
  dateRangeFilter,
  onDateRangeChange,
  dateRangePlaceholder,
  additionalFilters,
  toolbar,
  summary,
  bordered = false,
}: DataTableProps<TData>) {
  const { t } = useLocale();
  const searchPh = searchPlaceholder ?? t('dt.search');
  const empty = emptyMessage ?? t('dt.empty');
  const dateRangePh = dateRangePlaceholder ?? t('dt.dateRange');
  const columnHelper = useMemo(() => createColumnHelper<TData>(), []);

  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({});
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: initialPageSize,
  });
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [globalFilter, setGlobalFilter] = useState("");

  const getRowId = useCallback((row: TData) => {
    if (typeof keyField === "function") {
      return keyField(row);
    }
    return String(row[keyField]);
  }, [keyField]);

  const columns = useMemo(() => {
    const baseColumns = userColumns.map((col) =>
      columnHelper.accessor((row: TData): unknown => row[col.accessorKey ?? col.id], {
        id: col.id,
        header: col.header,
        cell: col.cell
          ? (info) => flexRender(col.cell!(info), info)
          : (info) => flexRender(info.column.columnDef.id, info),
        enableSorting: col.enableSorting ?? true,
        enableColumnFilter: col.enableFiltering ?? false,
        filterFn: col.filterFn ? (row,id,value)=>col.filterFn!(row.original,id,value) : undefined,
        meta: col.meta,
      })
    );

    const numberedColumns = rowNumberHeader
      ? [
          columnHelper.display({
            id: "rowNumber",
            header: rowNumberHeader,
            enableSorting: false,
            enableColumnFilter: false,
            cell: ({ table, row }) => {
              const { pageIndex, pageSize } = pagination;
              return pageIndex * pageSize + table.getRowModel().rows.indexOf(row) + 1;
            },
            meta: { className: "w-12 tabular-nums text-muted-foreground" },
          }),
          ...baseColumns,
        ]
      : baseColumns;

    if (showRowSelection) {
      return [
        columnHelper.display({
          id: "select",
          header: ({ table }) =>
            <Checkbox
              checked={table.getIsAllPageRowsSelected()}
              indeterminate={table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()}
              onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
              aria-label={t('dt.selectAll')}
            />,
          cell: ({ row }) =>
            <Checkbox
              checked={row.getIsSelected()}
              onCheckedChange={(value) => row.toggleSelected(!!value)}
              aria-label={t('dt.selectRow', { id: getRowId(row.original) })}
            />,
          enableSorting: false,
          enableColumnFilter: false,
          size: 40,
          meta: { align: "center" },
        }),
        ...numberedColumns,
      ];
    }
    return numberedColumns;
  }, [userColumns, columnHelper, showRowSelection, getRowId, rowNumberHeader, pagination]);

  const table = useTable({
    data,
    columns,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      pagination,
      rowSelection,
      globalFilter,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId,
    manualPagination: false,
    manualSorting: false,
    manualFiltering: false,
  });

  useEffect(() => {
    if (onRowSelect) {
      const ids = Object.keys(rowSelection).filter(id=>rowSelection[id]);
      onRowSelect(ids);
    }
  }, [rowSelection, onRowSelect]);

  useEffect(() => {
    if (selectedIds.length > 0) {
      setRowSelection({});
      selectedIds.forEach((id) => setRowSelection((prev) => ({ ...prev, [id]: true })));
    }
  }, [selectedIds]);

  const visibleColumns = table.getAllLeafColumns().filter((col) => col.getIsVisible());

  const handleSort = (columnId: string) => {
    const column = table.getColumn(columnId);
    if (!column?.getCanSort()) return;
    const currentSort = sorting.find((s) => s.id === columnId);
    if (currentSort) {
      setSorting((prev) =>
        prev.map((s) => (s.id === columnId ? { ...s, desc: !s.desc } : s))
      );
    } else {
      setSorting([{ id: columnId, desc: false }]);
    }
  };

  const renderSortIcon = (columnId: string) => {
    const column = table.getColumn(columnId);
    if (!column?.getCanSort()) return null;
    const currentSort = sorting.find((s) => s.id === columnId);
    if (currentSort) {
      return currentSort.desc ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />;
    }
    return <ChevronDown className="size-3.5 text-muted-foreground/50" />;
  };

  return (
    <div className={cn("space-y-4", className)}>
      {toolbar && <div>{toolbar}</div>}

      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3 shadow-xs">
        {showSearch && (
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={searchPh}
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              className="h-9 pl-9 bg-background"
            />
          </div>
        )}

        {dateRangeFilter !== undefined && onDateRangeChange && (
          <Popover open={!!dateRangeFilter} onOpenChange={(open) => !open && onDateRangeChange(null)}>
            <PopoverTrigger render={<Button variant="outline" size="sm" className="h-9 gap-2 font-normal text-foreground w-[280px] justify-start">
                <CalendarIcon className="size-4 text-muted-foreground" />
                <span>{dateRangeFilter ? `${dateRangeFilter.start} → ${dateRangeFilter.end}` : dateRangePlaceholder}</span>
                <ChevronDown className="size-3.5 text-muted-foreground" />
              </Button>} />
            <PopoverContent align="start" className="w-auto p-3">
              <CalendarIcon className="size-4" />
            </PopoverContent>
          </Popover>
        )}

        {additionalFilters}

        {showColumnVisibility && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="h-9 gap-2 ml-auto">
                <Columns3 className="size-4 text-muted-foreground" />
                <span>{t('dt.columns')}</span>
              </Button>} />
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuLabel className="text-xs">{t('dt.toggleColumns')}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {table
                .getAllLeafColumns()
                .filter((col) => col.id !== "select")
                .map((col) => (
                  <DropdownMenuCheckboxItem
                    key={col.id}
                    checked={col.getIsVisible()}
                    onCheckedChange={(checked) => col.toggleVisibility(!!checked)}
                  >
                    {typeof col.columnDef.header === 'string' ? col.columnDef.header : col.id}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {summary && <div>{summary}</div>}

      <div className="rounded-lg border bg-card overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id} className="hover:bg-transparent">
                  {headerGroup.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className={cn(
                        "text-xs font-semibold uppercase tracking-wider text-muted-foreground",
                        header.column.getCanSort() && "cursor-pointer select-none hover:text-foreground",
                        header.column.getSize() <= 50 && "w-10",
                        header.column.columnDef.meta?.align === "center" && "text-center",
                        header.column.columnDef.meta?.align === "right" && "text-right",
                        header.column.columnDef.meta?.headerClassName,
                        bordered && "border border-border"
                      )}
                      onClick={() => header.column.getCanSort() && handleSort(header.column.id)}
                      style={{ width: header.getSize() }}
                    >
                      <div className="flex items-center gap-1">
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {header.column.getCanSort() && renderSortIcon(header.column.id)}
                      </div>
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <TableRow key={i}>
                    {visibleColumns.map((col) => (
                      <TableCell key={col.id} className={cn(col.columnDef.meta?.className, col.columnDef.meta?.align === "center" && "text-center", col.columnDef.meta?.align === "right" && "text-right", bordered && "border border-border")}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={visibleColumns.length} className="py-12 text-center text-sm text-muted-foreground">
                    {emptyMessage}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() ? "selected" : undefined}
                    className={cn("hover:bg-muted/50 transition-colors", typeof row.original.__rowClassName === "string" && row.original.__rowClassName)}
                  >
                    {row.getVisibleCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          className={cn(
                            cell.column.columnDef.meta?.className,
                            cell.column.columnDef.meta?.align === "center" && "text-center",
                            cell.column.columnDef.meta?.align === "right" && "text-right",
                            bordered && "border border-border"
                          )}
                        >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {showPagination && (
          <div className="flex items-center justify-between px-4 py-3 border-t bg-card text-xs text-muted-foreground">
            <div>
              {t('dt.showing', {
                from: table.getRowModel().rows.length > 0 ? pagination.pageIndex * pagination.pageSize + 1 : 0,
                to: Math.min((pagination.pageIndex + 1) * pagination.pageSize, table.getFilteredRowModel().rows.length),
                total: table.getFilteredRowModel().rows.length,
              })}
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="size-8 rounded"
                disabled={pagination.pageIndex <= 0 || loading}
                onClick={() => table.previousPage()}
                aria-label={t('dt.prevPage')}
              >
                <ChevronLeft className="size-4" />
              </Button>

              {Array.from({ length: table.getPageCount() }).map((_, i) => {
                const pageNum = i + 1;
                if (
                  table.getPageCount() > 6 &&
                  pageNum !== 1 &&
                  pageNum !== table.getPageCount() &&
                  Math.abs(pageNum - (pagination.pageIndex + 1)) > 1
                ) {
                  if (pageNum === 2 || pageNum === table.getPageCount() - 1) {
                    return (
                      <span key={pageNum} className="px-1 text-muted-foreground">
                        …
                      </span>
                    );
                  }
                  return null;
                }

                const isActive = pageNum === pagination.pageIndex + 1;
                return (
                  <Button
                    key={pageNum}
                    variant={isActive ? "default" : "outline"}
                    size="icon"
                    className={cn(
                      "size-8 rounded text-xs font-medium",
                      isActive
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "text-muted-foreground"
                    )}
                    onClick={() => table.setPageIndex(pageNum - 1)}
                  >
                    {pageNum}
                  </Button>
                );
              })}

              <Button
                variant="outline"
                size="icon"
                className="size-8 rounded"
                disabled={pagination.pageIndex >= table.getPageCount() - 1 || loading}
                onClick={() => table.nextPage()}
                aria-label={t('dt.nextPage')}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
