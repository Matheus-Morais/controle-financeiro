import { parseBRLToCents } from "@/lib/money";

export function expenseAmountInput(value: string): string {
  return value.replace(/[^0-9.,]/g, "");
}

export function expenseTotalCents(value: string, perInstallment: boolean, count: number): number {
  const cents = parseBRLToCents(value) ?? 0;
  const validCount = Number.isInteger(count) && count >= 2 && count <= 72;
  const total = perInstallment ? cents * (validCount ? count : 0) : cents;
  return Number.isSafeInteger(total) ? total : 0;
}
