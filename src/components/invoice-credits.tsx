"use client";

import { useActionState, useState, useTransition } from "react";
import { saveInvoiceCredit, deleteInvoiceCredit } from "@/app/(app)/cartoes/[id]/actions";
import { formatDayMonth } from "@/lib/date";
import { Money } from "./money";
import { SubmitButton } from "./submit-button";
import type { InvoiceCredit } from "@/types/database";

type Credit = Pick<InvoiceCredit, "id" | "description" | "amount_cents" | "posted_date">;
const input = "min-h-11 w-full rounded-xl border border-neutral-300 bg-transparent px-3 text-sm dark:border-neutral-700";

function CreditForm({cardId, month, today, credit}: {
  cardId: string; month: string; today: string; credit?: Credit;
}) {
  const [state, action] = useActionState(saveInvoiceCredit.bind(null, cardId, month, credit?.id), undefined);
  return (
    <form action={action} className="mt-3 flex flex-col gap-2">
      <label className="text-xs font-medium">Descrição
        <input className={input} name="description" placeholder="Ex.: estorno de compra" maxLength={120} required defaultValue={credit?.description}/>
      </label>
      <label className="text-xs font-medium">Valor do crédito (R$)
        <input className={input} name="amount" inputMode="decimal" placeholder="0,00" required defaultValue={credit ? (credit.amount_cents / 100).toFixed(2).replace(".", ",") : ""}/>
      </label>
      <label className="text-xs font-medium">Data do crédito
        <input className={input} name="postedDate" type="date" required defaultValue={credit?.posted_date ?? today}/>
      </label>
      {state?.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      {state?.saved && <p role="status" className="text-sm text-brand">Crédito salvo.</p>}
      <SubmitButton>{credit ? "Salvar alteração" : "Registrar crédito"}</SubmitButton>
    </form>
  );
}

export function InvoiceCredits({cardId, month, today, credits, paid}: {
  cardId: string; month: string; today: string; credits: Credit[]; paid: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm dark:bg-neutral-900">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Estornos e créditos</h2>
        {!paid && <button type="button" onClick={() => setAdding(!adding)} className="text-sm font-medium text-brand">
          {adding ? "Fechar" : "+ Lançar crédito"}
        </button>}
      </div>
      <p className="mt-1 text-xs text-neutral-500">Registre apenas créditos que aparecem nesta fatura. O saldo credor abate as próximas faturas do mesmo cartão; não é um recebimento.</p>
      {paid && <p className="mt-1 text-xs text-neutral-500">Reabra a fatura para incluir ou corrigir créditos.</p>}
      {adding && <CreditForm cardId={cardId} month={month} today={today}/>}
      <ul className="mt-2 divide-y divide-neutral-200 dark:divide-neutral-800">
        {credits.map((credit) => (
          <li key={credit.id} className="py-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0"><p className="break-words text-sm font-medium">{credit.description}</p><p className="text-xs text-neutral-500">{formatDayMonth(credit.posted_date)}</p></div>
              <Money cents={-credit.amount_cents} className="shrink-0 font-semibold text-brand"/>
            </div>
            {!paid && <div className="mt-1 flex gap-3 text-xs">
              <button type="button" onClick={() => setEditing(editing === credit.id ? null : credit.id)} className="text-brand">{editing === credit.id ? "Fechar edição" : "Editar"}</button>
              <button type="button" disabled={pending} className="text-red-600" onClick={() => {
                if (!window.confirm("Excluir este crédito? O valor a pagar será recalculado.")) return;
                startTransition(async () => { const res = await deleteInvoiceCredit(credit.id); if (res.error) window.alert(res.error); });
              }}>Excluir</button>
            </div>}
            {editing === credit.id && !paid && <CreditForm key={credit.id} cardId={cardId} month={month} today={today} credit={credit}/>}
          </li>
        ))}
      </ul>
    </section>
  );
}
