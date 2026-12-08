"use client";

import { useActionState, useMemo, useState } from "react";
import { Select } from "@/components/select";
import { categoryOptions, sourceOptions, type CardOption, type Option } from "@/components/form-options";
import { SubmitButton } from "@/components/submit-button";
import { formatCents } from "@/lib/money";
import { expenseAmountInput, expenseTotalCents } from "@/lib/expense-entry";
import { formatDayMonth, formatMonthLabel } from "@/lib/date";
import { invoiceWithShift } from "@/lib/invoice-choice";

type ActionState = { error?: string } | undefined;
type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export interface ExpenseDefaults {
  description: string;
  amountCents: number;
  source: string;
  kind: "single" | "installment";
  installmentsCount: number;
  categoryId: string | null;
  purchaseDate: string;
  invoiceShift: number;
  invoiceLocked: boolean;
}

const label = "flex min-w-0 flex-col gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300";
const input = "min-h-11 min-w-0 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100";
const segment = "flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 text-center text-sm font-medium text-neutral-600 peer-checked:bg-brand peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-brand dark:text-neutral-300";

export function ExpenseForm({
  action, cards, accounts, categories, today, expense, defaultCardId,
}: {
  action: Action;
  cards: CardOption[];
  accounts: Option[];
  categories: Option[];
  today: string;
  expense?: ExpenseDefaults;
  defaultCardId?: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [amount, setAmount] = useState(expense ? (expense.amountCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "");
  const [kind, setKind] = useState<"single" | "installment">(expense?.kind ?? "single");
  const [amountMode, setAmountMode] = useState<"total" | "installment">("total");
  const [count, setCount] = useState(expense?.kind === "installment" ? String(expense.installmentsCount) : "2");
  const defaultSource = expense?.source ??
    (defaultCardId && cards.some((card) => card.id === defaultCardId)
      ? `card:${defaultCardId}`
      : cards[0] ? `card:${cards[0].id}` : accounts[0] ? `account:${accounts[0].id}` : "");
  const [source, setSource] = useState(defaultSource);
  const [purchaseDate, setPurchaseDate] = useState(expense?.purchaseDate ?? today);
  const [invoiceShift, setInvoiceShift] = useState(expense?.invoiceShift ?? 0);
  const card = source.startsWith("card:") ? cards.find((c) => `card:${c.id}` === source) : undefined;
  const canPickInvoice = card != null && /^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) && !expense?.invoiceLocked;
  const invoiceChoices = useMemo(() => {
    if (!card || !canPickInvoice) return [];
    const cycle = { closingDay: card.closing_day, dueDay: card.due_day };
    return [...new Set([-1, 0, 1, invoiceShift])].sort((a, b) => a - b)
      .map((shift) => ({ shift, ref: invoiceWithShift(purchaseDate, cycle, shift) }));
  }, [card, canPickInvoice, purchaseDate, invoiceShift]);
  const chosenInvoice = invoiceChoices.find((choice) => choice.shift === invoiceShift)?.ref;

  const quantity = Number(count);
  const validCount = Number.isInteger(quantity) && quantity >= 2 && quantity <= 72;
  const safeTotal = expenseTotalCents(amount, kind === "installment" && amountMode === "installment", quantity);
  const base = validCount ? Math.floor(safeTotal / quantity) : 0;
  const remainder = validCount ? safeTotal % quantity : 0;

  function changeMode(next: "total" | "installment") {
    if (next !== amountMode) {
      setAmount("");
      setAmountMode(next);
    }
  }

  return (
    <form action={formAction} className="mx-auto flex w-full flex-col gap-2.5 lg:max-w-2xl">
      <fieldset>
        <legend className="sr-only">Forma de pagamento</legend>
        <div className="flex gap-1 rounded-xl bg-neutral-200/70 p-1 dark:bg-neutral-800">
          {(["single", "installment"] as const).map((value) => (
            <label key={value} className="flex flex-1 cursor-pointer">
              <input type="radio" name="kind" value={value} checked={kind === value}
                onChange={() => {
                  if (value === "single" && amountMode === "installment") {
                    setAmount(safeTotal ? (safeTotal / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "");
                    setAmountMode("total");
                  }
                  setKind(value);
                }} className="peer sr-only" />
              <span className={segment}>{value === "single" ? "À vista" : "Parcelado"}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {kind === "installment" && (
        <fieldset>
          <legend className="sr-only">Como informar o valor</legend>
          <div className="flex gap-1 rounded-xl bg-neutral-100 p-1 dark:bg-neutral-800">
            {(["total", "installment"] as const).map((value) => (
              <label key={value} className="flex flex-1 cursor-pointer">
                <input type="radio" name="amount_mode" value={value} checked={amountMode === value}
                  onChange={() => changeMode(value)} className="peer sr-only" />
                <span className={segment}>{value === "total" ? "Valor total da compra" : "Valor da parcela"}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <label className={label}>
        {kind === "installment" && amountMode === "installment" ? "Valor da parcela" : "Valor total"}
        <span className="flex min-h-12 items-center gap-2 rounded-xl border border-neutral-300 bg-white px-3 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 dark:border-neutral-700 dark:bg-neutral-900">
          <span className="text-lg text-neutral-500">R$</span>
          <input inputMode="decimal" required value={amount}
            onChange={(e) => setAmount(expenseAmountInput(e.target.value))}
            placeholder="0,00" aria-label={kind === "installment" && amountMode === "installment" ? "Valor da parcela" : "Valor total"}
            className="w-full min-w-0 border-0 bg-transparent p-0 text-2xl font-bold tabular-nums text-neutral-900 outline-none placeholder:text-neutral-400 focus:ring-0 dark:text-neutral-100" />
        </span>
      </label>
      <input type="hidden" name="amount_cents" value={safeTotal} />

      <label className={label}>
        Descrição
        <input name="description" required defaultValue={expense?.description}
          placeholder="Ex.: Mercado do mês" className={input} />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          Data da compra
          <input name="purchase_date" type="date" required value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className={input} />
        </label>
        <div className={label}>
          <span>Categoria (opcional)</span>
          <Select name="category_id" defaultValue={expense?.categoryId ?? ""} title="Categoria"
            ariaLabel="Categoria" options={categoryOptions(categories)} className="min-h-11 py-2" />
        </div>
      </div>

      <div className={label}>
        <span>Onde</span>
        <Select name="source" value={source} onChange={(value) => { setSource(value); setInvoiceShift(0); }} title="Onde foi o gasto"
          ariaLabel="Onde" options={sourceOptions(cards, accounts)} className="min-h-11 py-2" />
      </div>

      {canPickInvoice && chosenInvoice && (
        <div className={label}>
          <span>Fatura</span>
          <Select value={String(invoiceShift)} onChange={(value) => setInvoiceShift(Number(value))}
            title="Em qual fatura entra" ariaLabel="Fatura" className="min-h-11 py-2"
            options={invoiceChoices.map(({ shift, ref }) => ({
              value: String(shift), label: formatMonthLabel(ref.referenceMonth),
              hint: `${shift === 0 ? "automática · " : ""}vence ${formatDayMonth(ref.dueDate)}`,
            }))} />
          <input type="hidden" name="invoice_month" value={invoiceShift === 0 ? "" : chosenInvoice.referenceMonth} />
        </div>
      )}

      {kind === "installment" && (
        <div className="flex items-end gap-3">
          <label className={`${label} w-28 shrink-0`}>
            Parcelas
            <input name="installments_count" type="number" min={2} max={72} required value={count}
              onChange={(e) => setCount(e.target.value)} className={input} />
          </label>
          {safeTotal > 0 && validCount && (
            <p className="pb-1 text-xs leading-5 text-neutral-600 dark:text-neutral-300" aria-live="polite">
              {quantity}× de {formatCents(base)}{remainder > 0 && ` a ${formatCents(base + 1)}`}
              {" · "}Total <strong>{formatCents(safeTotal)}</strong>
            </p>
          )}
        </div>
      )}
      {state?.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      <div className="mt-1">
        <SubmitButton pendingLabel="Salvando…">{expense ? "Salvar alterações" : "Salvar gasto"}</SubmitButton>
      </div>
    </form>
  );
}
