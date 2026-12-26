-- Créditos confirmados pelo emissor: não são receitas, nem gastos negativos.
-- A compra original e suas parcelas permanecem exatamente como foram lançadas.
alter table public.invoices add constraint invoices_id_user_uk unique (id, user_id);

create table public.invoice_credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_id uuid not null,
  description text not null check (length(trim(description)) between 1 and 120),
  amount_cents bigint not null check (amount_cents between 1 and 99999999999),
  posted_date date not null,
  created_at timestamptz not null default now(),
  constraint invoice_credits_invoice_fk foreign key (invoice_id, user_id)
    references public.invoices(id, user_id) on delete cascade
);

create index invoice_credits_invoice_idx on public.invoice_credits(invoice_id);
create index invoice_credits_user_idx on public.invoice_credits(user_id);
alter table public.invoice_credits enable row level security;
revoke all on public.invoice_credits from public, anon;
grant select, insert, update, delete on public.invoice_credits to authenticated;
create policy invoice_credits_read on public.invoice_credits for select to authenticated
  using ((select auth.uid()) = user_id);
create policy invoice_credits_insert on public.invoice_credits for insert to authenticated
  with check ((select auth.uid()) = user_id and exists (
    select 1 from public.invoices v where v.id = invoice_id and v.user_id = (select auth.uid()) and v.status = 'open'
  ));
create policy invoice_credits_update on public.invoice_credits for update to authenticated
  using ((select auth.uid()) = user_id and exists (
    select 1 from public.invoices v where v.id = invoice_id and v.user_id = (select auth.uid()) and v.status = 'open'
  ))
  with check ((select auth.uid()) = user_id and exists (
    select 1 from public.invoices v where v.id = invoice_id and v.user_id = (select auth.uid()) and v.status = 'open'
  ));
create policy invoice_credits_delete on public.invoice_credits for delete to authenticated
  using ((select auth.uid()) = user_id and exists (
    select 1 from public.invoices v where v.id = invoice_id and v.user_id = (select auth.uid()) and v.status = 'open'
  ));

-- Capa e crédito no mesmo commit. Um crédito pode cair numa fatura sem compras.
create function public.create_invoice_credit(
  p_card_id uuid, p_reference_month date, p_closing_date date, p_due_date date,
  p_description text, p_amount_cents bigint, p_posted_date date
) returns uuid
language plpgsql security invoker set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_invoice uuid;
  v_credit uuid;
begin
  if v_user is null or not exists (select 1 from cards where id = p_card_id and user_id = v_user) then
    raise exception 'Cartão não encontrado.' using errcode = '42501';
  end if;
  if extract(day from p_reference_month) <> 1 then
    raise exception 'Fatura inválida.';
  end if;
  insert into invoices (user_id, card_id, reference_month, closing_date, due_date)
    values (v_user, p_card_id, p_reference_month, p_closing_date, p_due_date)
    on conflict (card_id, reference_month) do nothing;
  select id into v_invoice from invoices
    where card_id = p_card_id and user_id = v_user and reference_month = p_reference_month
      and status = 'open' for update;
  if v_invoice is null then
    raise exception 'Reabra a fatura antes de lançar um crédito.';
  end if;
  insert into invoice_credits (user_id, invoice_id, description, amount_cents, posted_date)
    values (v_user, v_invoice, trim(p_description), p_amount_cents, p_posted_date)
    returning id into v_credit;
  return v_credit;
end;
$$;
revoke execute on function public.create_invoice_credit(uuid,date,date,date,text,bigint,date) from public, anon, service_role;
grant execute on function public.create_invoice_credit(uuid,date,date,date,text,bigint,date) to authenticated;

-- Saldo credor nunca atravessa cartões. S = soma acumulada (compras - créditos).
-- max(0, max(S até aqui)) - S = o crédito remanescente após cada competência.
-- Isso equivale a aplicar max(0, crédito anterior + crédito do mês - compras)
-- em ordem cronológica, sem transportar dívidas nem lançar renda artificial.
create view public.invoice_balances with (security_invoker = true) as
with amounts as (
  select v.id, v.user_id, v.card_id, v.reference_month, v.closing_date, v.due_date, v.status,
    coalesce((select sum(i.amount_cents)::bigint from public.installments i
      where i.user_id = v.user_id and i.card_id = v.card_id
        and i.reference_month = v.reference_month and i.deleted_at is null),0) as gross_cents,
    coalesce((select sum(c.amount_cents)::bigint from public.invoice_credits c
      where c.invoice_id = v.id and c.user_id = v.user_id),0) as credit_cents
  from public.invoices v
), running as (
  select *, sum(gross_cents - credit_cents) over (
    partition by user_id, card_id order by reference_month rows unbounded preceding
  ) as cumulative
  from amounts
), carries as (
  select *, (greatest(0, max(cumulative) over (
    partition by user_id, card_id order by reference_month rows unbounded preceding
  )) - cumulative)::bigint as carry_cents
  from running
), prior as (
  select *, lag(carry_cents, 1, 0::bigint) over (
    partition by user_id, card_id order by reference_month
  ) as previous_credit_cents
  from carries
)
select id, user_id, card_id, reference_month, closing_date, due_date, status,
  gross_cents, credit_cents, previous_credit_cents, carry_cents,
  greatest(0, gross_cents - credit_cents - previous_credit_cents)::bigint as total_cents
from prior;
revoke all on public.invoice_balances from public, anon, service_role;
grant select on public.invoice_balances to authenticated;

-- Meses vazios também exibem o crédito do último mês existente (sem criar faturas).
create function public.invoice_balances_for(p_card_ids uuid[], p_months date[])
returns table(card_id uuid, reference_month date, gross_cents bigint, credit_cents bigint,
  previous_credit_cents bigint, carry_cents bigint, total_cents bigint)
language sql stable security invoker set search_path = public
as $$
  select c.id, m.month,
    case when b.reference_month = m.month then b.gross_cents else 0 end,
    case when b.reference_month = m.month then b.credit_cents else 0 end,
    coalesce(case when b.reference_month = m.month then b.previous_credit_cents else b.carry_cents end,0),
    coalesce(b.carry_cents,0),
    case when b.reference_month = m.month then b.total_cents else 0 end
  from cards c cross join (select distinct unnest(p_months) as month) m
  left join lateral (
    select * from invoice_balances v where v.card_id = c.id and v.reference_month <= m.month
    order by v.reference_month desc limit 1
  ) b on true
  where c.id = any(p_card_ids);
$$;
revoke execute on function public.invoice_balances_for(uuid[],date[]) from public, anon, service_role;
grant execute on function public.invoice_balances_for(uuid[],date[]) to authenticated;

-- O caixa usa o líquido a pagar; relatórios de compras por categoria continuam brutos.
create or replace function public.month_cash_flow(p_month date)
returns jsonb language sql stable security invoker set search_path = public
as $$
  select jsonb_build_object(
    'income_cents', coalesce((select sum(amount_cents)::bigint from incomes where reference_month = p_month),0),
    'cash_spending_cents', coalesce((select sum(amount_cents)::bigint from installments
      where reference_month = p_month and card_id is null and deleted_at is null),0),
    'invoices', coalesce((select jsonb_agg(to_jsonb(x) order by x.due_date) from (
      select v.id, v.card_id, c.name as card_name, c.color as card_color,
        v.reference_month, v.closing_date, v.due_date, v.status, v.total_cents, v.carry_cents
      from invoice_balances v left join cards c on c.id = v.card_id
      where v.due_date >= p_month and v.due_date < (p_month + interval '1 month')::date
    ) x),'[]'::jsonb)
  );
$$;
revoke execute on function public.month_cash_flow(date) from public, anon, service_role;
grant execute on function public.month_cash_flow(date) to authenticated;

create or replace function public.card_committed_cents(p_card_id uuid)
returns bigint language sql stable security invoker set search_path = public
as $$
  select coalesce(sum(total_cents),0)::bigint from invoice_balances
    where card_id = p_card_id and status = 'open';
$$;
revoke execute on function public.card_committed_cents(uuid) from public, anon, service_role;
grant execute on function public.card_committed_cents(uuid) to authenticated;

-- Não apagar a capa de fatura que contém créditos ao excluir um gasto.
create or replace function public.delete_expense_atomic(
  p_transaction_id    uuid,
  p_include_recurring boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id       uuid := auth.uid();
  v_recurring_id  uuid;
  v_found         boolean;
  v_tx_ids        uuid[];
  -- Pares (card_id, reference_month) das parcelas apagadas: as capas de fatura
  -- dessas competências podem ter ficado sem nenhuma parcela.
  v_touched       jsonb := '[]'::jsonb;
  v_installments  int := 0;
  v_transactions  int := 0;
  v_invoices      int := 0;
  v_recurring     int := 0;
begin
  if v_user_id is null then
    raise exception 'não autenticado' using errcode = '42501';
  end if;

  -- A RLS já escopa o select: id de outro usuário simplesmente não retorna.
  select recurring_id, true into v_recurring_id, v_found
  from transactions
  where id = p_transaction_id;

  if not coalesce(v_found, false) then
    raise exception 'gasto não encontrado' using errcode = 'P0002';
  end if;

  -- Recorrente + "apagar a assinatura": o alvo passa a ser TODAS as ocorrências
  -- materializadas do template. Sem isso, apagar só o template deixaria as
  -- ocorrências como gastos avulsos sem vínculo (`recurring_id` vira null pelo
  -- `on delete set null` da FK) — que é o defeito que esta migration corrige.
  if p_include_recurring and v_recurring_id is not null then
    select array_agg(id) into v_tx_ids
    from transactions
    where recurring_id = v_recurring_id;
  else
    v_tx_ids := array[p_transaction_id];
  end if;

  -- Todas as parcelas, de TODAS as competências — inclusive as pagas e as já
  -- soft-deleted. "Para sempre" é isso; o escopo por mês continua no soft-delete.
  with removed as (
    delete from installments
    where transaction_id = any(v_tx_ids)
    returning card_id, reference_month
  )
  select
    count(*),
    coalesce(
      jsonb_agg(distinct jsonb_build_array(card_id, reference_month))
        filter (where card_id is not null),
      '[]'::jsonb
    )
  into v_installments, v_touched
  from removed;

  delete from transactions where id = any(v_tx_ids);
  get diagnostics v_transactions = row_count;

  if p_include_recurring and v_recurring_id is not null then
    delete from recurring_expenses where id = v_recurring_id;
    get diagnostics v_recurring = row_count;
  end if;

  -- Capa de fatura que ficou sem nenhuma parcela vira lixo na tela do cartão.
  -- Fatura PAGA nunca é apagada: marcar como paga é registro do usuário, não
  -- resíduo de cálculo.
  delete from invoices i
  where i.status <> 'paid'
    and (i.card_id, i.reference_month) in (
      select (e ->> 0)::uuid, (e ->> 1)::date
      from jsonb_array_elements(v_touched) e
    )
    and not exists (select 1 from invoice_credits cr where cr.invoice_id = i.id)
    and not exists (
      select 1 from installments x
      where x.card_id = i.card_id
        and x.reference_month = i.reference_month
    );
  get diagnostics v_invoices = row_count;

  return jsonb_build_object(
    'installments', v_installments,
    'transactions', v_transactions,
    'invoices',     v_invoices,
    'recurring',    v_recurring
  );
end;
$$;

revoke execute on function public.delete_expense_atomic(uuid, boolean) from public, anon, service_role;
grant  execute on function public.delete_expense_atomic(uuid, boolean) to authenticated;
