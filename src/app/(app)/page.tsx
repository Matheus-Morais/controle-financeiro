import Link from "next/link";
import {
  ArrowRight,
  ChartColumn,
  CreditCard,
  PiggyBank,
  Receipt,
  Repeat,
  Search,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import {
  currentReferenceMonth,
  formatDayMonth,
  shiftReferenceMonth,
  shortMonthLabel,
  todayISO,
} from "@/lib/date";
import { monthCashFlow, monthlyTotals, spendingByCategory, type InvoiceDue } from "@/lib/reports";
import { formatCents } from "@/lib/money";
import { Money } from "@/components/money";
import { HideValuesToggle } from "@/components/hide-values-toggle";
import { SpendingCharts, type CategorySlice } from "@/components/spending-charts";
import { MonthNav } from "@/components/month-nav";
import { getSessionUser } from "@/lib/auth";
import { materializeRecurringMonths } from "@/lib/recurring";
import type { InvoiceState } from "@/lib/invoice";

const DEFAULT_TZ = "America/Sao_Paulo";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string }>;
}) {
  const supabase = await createClient();
  const { mes } = await searchParams;

  // O timezone do usuário decide o "hoje" e o mês corrente (default de fallback).
  // O profile e a sessão não dependem um do outro: buscá-los em paralelo tira um
  // round-trip do caminho crítico (o `getSessionUser` já veio quente do layout).
  const [{ data: profile }, user] = await Promise.all([
    supabase.from("profiles").select("display_name, timezone").single(),
    getSessionUser(),
  ]);
  const tz = profile?.timezone ?? DEFAULT_TZ;
  const today = todayISO(tz);
  const month = mes ?? currentReferenceMonth(tz);
  const nextMonth = shiftReferenceMonth(month, 1);

  // Materializa recorrentes do mês exibido e do seguinte, para que tanto o mês
  // quanto o "previsto" do gráfico incluam assinaturas ainda não alcançadas pelo
  // cron do dia 1 (mesmo padrão da lista de cartões). Materializar só o mês
  // seguinte deixava o próprio mês do dashboard dependendo do cron ter rodado.
  // Os dois meses vão no MESMO lote: eram duas cadeias de quatro selects em série.
  if (user) {
    await materializeRecurringMonths(supabase, user.id, [month, nextMonth]);
  }

  const [{ data: cards }, { data: categories }, spending, monthly, flow, [forecastNext]] =
    await Promise.all([
      supabase.from("cards").select("id, name").eq("active", true),
      supabase.from("categories").select("id, name, color"),
      spendingByCategory(supabase, month),
      monthlyTotals(supabase, month, 6),
      monthCashFlow(supabase, month, today),
      monthlyTotals(supabase, nextMonth, 1),
    ]);

  // Gráficos permanecem por COMPETÊNCIA (o que foi lançado no mês).
  const byCategory: CategorySlice[] = [
    ...(categories ?? []).map((c) => ({
      name: c.name,
      value: spending.get(c.id) ?? 0,
      color: c.color ?? "#94a3b8",
    })),
    ...(spending.get("none") ? [{ name: "Sem categoria", value: spending.get("none")!, color: "#cbd5e1" }] : []),
  ];
  const monthlyBars = monthly.map((m) => ({ label: shortMonthLabel(m.month), value: m.cents }));
  const forecastBar = { label: shortMonthLabel(nextMonth), value: forecastNext.cents, forecast: true };
  const hasChartData = byCategory.some((c) => c.value > 0) || monthlyBars.some((m) => m.value > 0);

  const firstName = profile?.display_name?.split(" ")[0] ?? "";
  const nothingThisMonth =
    flow.income === 0 && flow.toPay === 0 && flow.invoicesDue.length === 0 && !hasChartData;

  // Detalhamento do "a pagar": faturas + à vista.
  const payHintParts: string[] = [];
  if (flow.invoicesTotal > 0) payHintParts.push(`${formatCents(flow.invoicesTotal)} em faturas`);
  if (flow.cashSpending > 0) payHintParts.push(`${formatCents(flow.cashSpending)} à vista`);

  // Faturas do mês em duas seções: as ainda em aberto e as já pagas — ao marcar
  // uma fatura como paga ela sai de uma lista e entra na outra.
  const invoicesToPay = flow.invoicesDue.filter((inv) => inv.state !== "paid");
  const invoicesPaid = flow.invoicesDue.filter((inv) => inv.state === "paid");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-neutral-500">Olá{firstName ? `, ${firstName}` : ""} 👋</p>
          <h1 className="text-2xl font-bold">Resumo do mês</h1>
        </div>
        <HideValuesToggle className="-mr-2" />
      </header>

      <MonthNav basePath="/" refMonth={month} />

      <div key={month} className="flex flex-col gap-6 animate-month-in motion-reduce:animate-none">
        {/* Fluxo de caixa do mês */}
        <div className="grid grid-cols-2 gap-3 md:max-w-2xl">
          <SummaryCard
            icon={<TrendingUp className="text-brand" size={18} />}
            label="Entradas"
            value={<Money cents={flow.income} />}
          />
          <SummaryCard
            icon={<TrendingDown className="text-red-500" size={18} />}
            label="A pagar no mês"
            value={<Money cents={flow.toPay} />}
            hint={payHintParts.join(" + ") || undefined}
          />
        </div>

        <div className="rounded-2xl bg-white p-4 shadow-sm dark:bg-neutral-900">
          <p className="text-xs text-neutral-500">Sobra do mês (entradas − a pagar)</p>
          <p className={`text-3xl font-bold ${flow.leftover < 0 ? "text-red-500" : "text-brand"}`}>
            <Money cents={flow.leftover} />
          </p>
        </div>

        {/* Diagnóstico inteligente com IA */}
        <Link
          href={`/assistente?mes=${month}`}
          className="flex items-center justify-between gap-3 rounded-2xl border border-brand/20 bg-gradient-to-r from-brand/5 via-brand/10 to-transparent p-4 shadow-sm transition active:scale-[0.99] hover:border-brand/40"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white shadow-sm">
              <Sparkles size={20} />
            </span>
            <div>
              <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Diagnóstico com IA
              </p>
              <p className="text-xs text-neutral-500">
                Audite ralos de dinheiro, metas e economias deste mês
              </p>
            </div>
          </div>
          <ArrowRight size={18} className="shrink-0 text-brand" />
        </Link>

        {nothingThisMonth && (
          <p className="py-4 text-center text-sm text-neutral-500">Sem movimentações neste mês.</p>
        )}

        {/* Faturas cujo vencimento cai neste mês, separadas por já resolvidas ou não */}
        {invoicesToPay.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">Faturas em aberto</h2>
            <ul className="flex flex-col gap-2">
              {invoicesToPay.map((inv) => (
                <InvoiceRow key={inv.id} inv={inv} />
              ))}
            </ul>
          </section>
        )}

        {invoicesPaid.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">Faturas pagas</h2>
            <ul className="flex flex-col gap-2">
              {invoicesPaid.map((inv) => (
                <InvoiceRow key={inv.id} inv={inv} />
              ))}
            </ul>
          </section>
        )}

        {/* Gráficos por competência (o que foi lançado no mês) */}
        {hasChartData && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-neutral-500">Compras e gastos brutos por competência (antes dos estornos)</p>
              <Link
                href={`/graficos?mes=${month}`}
                className="shrink-0 text-sm font-medium text-brand"
              >
                Ver mais
              </Link>
            </div>
            <SpendingCharts byCategory={byCategory} monthly={monthlyBars} forecastNext={forecastBar} />
          </div>
        )}
      </div>

      {/* Duas linhas de três: com o atalho da busca eram seis, e seis colunas
          numa tela de celular deixam o rótulo ilegível. */}
      <div className="grid grid-cols-3 gap-2 md:grid-cols-6 md:gap-3">
        <QuickLink href="/gastos" icon={<Search size={20} />} label="Buscar" />
        <QuickLink href="/recebimentos" icon={<PiggyBank size={20} />} label="Renda" />
        <QuickLink href="/contas" icon={<Receipt size={20} />} label="Contas" />
        <QuickLink href="/recorrentes" icon={<Repeat size={20} />} label="Recorrentes" />
        <QuickLink href="/orcamento" icon={<Target size={20} />} label="Orçamento" />
        <QuickLink href="/graficos" icon={<ChartColumn size={20} />} label="Gráficos" />
      </div>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Seus cartões</h2>
          <Link href="/cartoes" className="text-sm font-medium text-brand">
            Ver todos
          </Link>
        </div>
        {cards && cards.length > 0 ? (
          <p className="text-sm text-neutral-500">
            {cards.length} cartão(ões) ativo(s). Abra a aba Cartões para ver as faturas.
          </p>
        ) : (
          <Link
            href="/cartoes/novo"
            className="flex items-center gap-3 rounded-2xl border border-dashed border-neutral-300 p-4 dark:border-neutral-700"
          >
            <CreditCard className="text-brand" />
            <span className="text-sm">Cadastre seu primeiro cartão para começar.</span>
          </Link>
        )}
      </section>
    </div>
  );
}

const STATE_STYLES: Record<InvoiceState, { label: string; className: string }> = {
  paid: { label: "Paga", className: "bg-brand/10 text-brand" },
  to_pay: {
    label: "A pagar",
    className: "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
  },
  forecast: {
    label: "Prevista",
    className: "bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400",
  },
};

function InvoiceStateBadge({ state }: { state: InvoiceState }) {
  const { label, className } = STATE_STYLES[state];
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${className}`}>{label}</span>
  );
}

function InvoiceRow({ inv }: { inv: InvoiceDue }) {
  return (
    <li>
      <Link
        href={`/cartoes/${inv.cardId}?mes=${inv.referenceMonth}`}
        className="flex items-center justify-between gap-3 rounded-xl bg-white p-3 shadow-sm dark:bg-neutral-900"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: inv.cardColor }}
          />
          <div className="min-w-0">
            <p className="truncate font-medium">{inv.cardName}</p>
            <p className="text-xs text-neutral-500">vence em {formatDayMonth(inv.dueDate)}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Money cents={inv.totalCents} className="font-semibold" />
          {inv.totalCents === 0 && inv.state !== "paid" ? <span className="text-xs text-brand">Sem valor a pagar</span> : <InvoiceStateBadge state={inv.state} />}
          {!!inv.carryCents && <span className="text-xs text-brand">Crédito: <Money cents={inv.carryCents}/></span>}
        </div>
      </Link>
    </li>
  );
}

function SummaryCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  /** ReactNode, e não string: o valor vem embrulhado em `<Money>`. */
  value: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm dark:bg-neutral-900">
      <div className="mb-2 flex items-center gap-2 text-xs text-neutral-500">
        {icon}
        {label}
      </div>
      <p className="text-xl font-bold">{value}</p>
      {/* O detalhamento é quase todo número, então o bloco inteiro é um valor. */}
      {hint && (
        <p data-money className="mt-1 text-[11px] text-neutral-400">
          {hint}
        </p>
      )}
    </div>
  );
}

function QuickLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    // `p-2` + rótulo de 10px: com cinco atalhos na linha cada célula fica em
    // torno de 62px num aparelho de 360px, e "Recorrentes" só cabe assim.
    <Link
      href={href}
      className="flex flex-col items-center gap-1.5 rounded-2xl bg-white p-2 text-brand shadow-sm dark:bg-neutral-900"
    >
      {icon}
      <span className="w-full truncate text-center text-[10px] font-medium text-neutral-600 dark:text-neutral-300">
        {label}
      </span>
    </Link>
  );
}
