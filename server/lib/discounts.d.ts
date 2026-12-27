import type { Transaction } from '../../src/api/client';

export type DiscountTotals = { grossCents: number; discountCents: number };
export function invoiceDiscount(tx: Transaction): DiscountTotals;
export function discountRate(totals: DiscountTotals): number;
export function addPaidDiscount(totals: DiscountTotals, tx: Transaction): void;
