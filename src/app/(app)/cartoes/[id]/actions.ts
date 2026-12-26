"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { shiftReferenceMonth } from "@/lib/date";

type ActionState = { error?: string } | void;

const MONTH_RE = /^\d{4}-\d{2}-01$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export interface DeleteInstallmentInput {
  transactionId: string;
  /**
   * Cartão da tela, quando a exclusão parte de uma fatura. `null` para gasto de
   * conta (PIX/boleto), que não tem cartão — o escopo real é sempre
   * (transação × competência), o cartão nunca entrou na query.
   */
  cardId: string | null;
  /** Competência exibida na tela (`YYYY-MM-01`). Base do escopo. */
  fromMonth: string;
  /** "month" = só esta competência; "forward" = desta em diante. */
  scope: "month" | "forward";
}

/**
 * Exclui (soft-delete) parcelas de um gasto no cartão. Marca `deleted_at` em vez
 * de apagar: a parcela some do total, mas continua visível (esmaecida). NUNCA
 * toca competências anteriores a `fromMonth` — histórico é preservado.
 *
 * - scope "month": só a parcela desta competência.
 * - scope "forward": esta competência e todas as seguintes deste gasto.
 *
 * Para gastos recorrentes, "forward" também desativa o template (o cron para de
 * materializar) e marca as ocorrências futuras já materializadas.
 */
export async function softDeleteInstallments(input: DeleteInstallmentInput): Promise<ActionState> {
  const { transactionId, cardId, fromMonth, scope } = input;
  if (
    !UUID_RE.test(transactionId) ||
    (cardId !== null && !UUID_RE.test(cardId)) ||
    !MONTH_RE.test(fromMonth)
  ) {
    return { error: "Dados inválidos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado." };

  const { data: tx } = await supabase
    .from("transactions")
    .select("id, kind, recurring_id")
    .eq("id", transactionId)
    .single();
  if (!tx) return { error: "Gasto não encontrado." };

  const now = new Date().toISOString();

  // Parcelas deste gasto, a partir da competência escolhida (nunca anteriores).
  {
    let q = supabase
      .from("installments")
      .update({ deleted_at: now })
      .eq("transaction_id", transactionId)
      .is("deleted_at", null);
    q = scope === "forward" ? q.gte("reference_month", fromMonth) : q.eq("reference_month", fromMonth);
    const { error } = await q;
    if (error) return { error: error.message };
  }

  // Recorrente + "forward": encerra o template e marca ocorrências futuras.
  if (scope === "forward" && tx.kind === "recurring" && tx.recurring_id) {
    const recurringId = tx.recurring_id;

    await supabase
      .from("recurring_expenses")
      .update({ active: false, end_month: shiftReferenceMonth(fromMonth, -1) })
      .eq("id", recurringId);

    const { data: siblings } = await supabase
      .from("transactions")
      .select("id")
      .eq("recurring_id", recurringId);
    const siblingIds = (siblings ?? []).map((s) => s.id);
    if (siblingIds.length) {
      await supabase
        .from("installments")
        .update({ deleted_at: now })
        .in("transaction_id", siblingIds)
        .gte("reference_month", fromMonth)
        .is("deleted_at", null);
    }
  }

  revalidatePath("/", "layout");
}

/**
 * Restaura (undo do soft-delete) a parcela de um gasto numa competência. Reverte
 * só o mês clicado — se a exclusão foi "em diante", cada mês é restaurado à parte.
 */
export async function restoreInstallment(input: {
  transactionId: string;
  month: string;
}): Promise<ActionState> {
  const { transactionId, month } = input;
  if (!UUID_RE.test(transactionId) || !MONTH_RE.test(month)) {
    return { error: "Dados inválidos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado." };

  const { error } = await supabase
    .from("installments")
    .update({ deleted_at: null })
    .eq("transaction_id", transactionId)
    .eq("reference_month", month);
  if (error) return { error: error.message };

  revalidatePath("/", "layout");
}

/** Crédito confirmado na fatura, nunca recebido em dinheiro. */
export async function saveInvoiceCredit(
  cardId: string,
  month: string,
  creditId: string | undefined,
  _previous: { error?: string; saved?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; saved?: boolean }> {
  const { invoiceCreditSchema } = await import("@/lib/invoice-credit");
  const { invoiceRefForMonth, ymd } = await import("@/lib/invoice");
  const parsed = invoiceCreditSchema.safeParse({
    cardId, month, creditId,
    description: formData.get("description"),
    amount: formData.get("amount"),
    postedDate: formData.get("postedDate"),
  });
  if (!parsed.success) return { error: "Confira a descrição, o valor positivo e a data do crédito." };
  const v = parsed.data;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { error: "Não autenticado." };
  const { data: card } = await db.from("cards").select("closing_day, due_day")
    .eq("id", v.cardId).eq("user_id", user.id).maybeSingle();
  if (!card) return { error: "Cartão não encontrado." };
  const { data: invoice } = await db.from("invoices").select("id, status")
    .eq("card_id", v.cardId).eq("reference_month", v.month).eq("user_id", user.id).maybeSingle();
  if (invoice?.status === "paid") return { error: "Reabra a fatura antes de alterar créditos." };
  if (v.creditId) {
    if (!invoice) return { error: "Fatura não encontrada." };
    const { data, error } = await db.from("invoice_credits").update({
      description: v.description, amount_cents: v.amount, posted_date: v.postedDate,
    }).eq("id", v.creditId).eq("user_id", user.id).eq("invoice_id", invoice.id).select("id").maybeSingle();
    if (error || !data) return { error: "Não foi possível alterar o crédito." };
  } else {
    const [year, month0] = ymd(v.month);
    const ref = invoiceRefForMonth(year, month0, { closingDay: card.closing_day, dueDay: card.due_day });
    const { error } = await db.rpc("create_invoice_credit", {
      p_card_id: v.cardId, p_reference_month: v.month, p_closing_date: ref.closingDate,
      p_due_date: ref.dueDate, p_amount_cents: v.amount, p_description: v.description,
      p_posted_date: v.postedDate,
    });
    if (error) return { error: "Não foi possível registrar o crédito. Confira se a fatura está aberta." };
  }
  revalidatePath("/", "layout");
  return { saved: true };
}

export async function deleteInvoiceCredit(creditId: string): Promise<{ error?: string }> {
  if (!UUID_RE.test(creditId)) return { error: "Crédito inválido." };
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { error: "Não autenticado." };
  const { data, error } = await db.from("invoice_credits").delete()
    .eq("id", creditId).eq("user_id", user.id).select("id").maybeSingle();
  if (error || !data) return { error: "Não foi possível excluir. Confira se a fatura está aberta." };
  revalidatePath("/", "layout");
  return {};
}
