-- Teste de integração isolado: aplicar migrations antes; todos os dados são fictícios.
begin;
insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'credit-test-one@example.invalid'),
  ('22222222-2222-4222-8222-222222222222', 'credit-test-two@example.invalid');
insert into cards(id,user_id,name,closing_day,due_day) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','A',25,10),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','11111111-1111-4111-8111-111111111111','B',25,10),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','22222222-2222-4222-8222-222222222222','C',25,10);
insert into invoices(user_id,card_id,reference_month,closing_date,due_date)
select '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', m::date, (m + interval '24 days')::date, (m + interval '1 month 9 days')::date
from generate_series('2026-11-01'::date,'2027-03-01'::date,'1 month') m
where m <> '2027-01-01'::date;
insert into transactions(id,user_id,card_id,description,kind,total_amount_cents,purchase_date,installments_count)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Compra teste','installment',40000,'2026-11-01',4);
insert into installments(user_id,transaction_id,card_id,number,amount_cents,reference_month)
select '11111111-1111-4111-8111-111111111111','dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',row_number() over(order by m),10000,m::date
from generate_series('2026-11-01'::date,'2027-03-01'::date,'1 month') m where m <> '2027-01-01'::date;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select create_invoice_credit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2026-12-01','2026-12-25','2027-01-10','Estorno integral',25000,'2026-12-20');
do $$
declare m record;
begin
  select * into m from invoice_balances where card_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and reference_month = '2026-11-01';
  assert m.total_cents = 10000 and m.carry_cents = 0, 'crédito não altera o mês anterior';
  select * into m from invoice_balances where reference_month = '2026-12-01';
  assert m.total_cents = 0 and m.carry_cents = 15000, 'saldo credor excedente';
  select * into m from invoice_balances_for(array['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[],array['2027-01-01']::date[]);
  assert m.total_cents = 0 and m.previous_credit_cents = 15000 and m.carry_cents = 15000, 'mês sem fatura preserva o crédito';
  select * into m from invoice_balances where reference_month = '2027-02-01';
  assert m.total_cents = 0 and m.carry_cents = 5000, 'compensação parcial';
  select * into m from invoice_balances where reference_month = '2027-03-01';
  assert m.total_cents = 5000 and m.carry_cents = 0, 'crédito não é aplicado duas vezes';
  assert (select (month_cash_flow('2027-01-01')->'invoices'->0->>'total_cents')::bigint) = 0, 'caixa usa valor líquido';
  assert (select count(*) from installments) = 4, 'parcelas preservadas';
  assert card_committed_cents('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 15000, 'limite considera créditos';
  select * into m from invoice_balances_for(array['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']::uuid[],array['2026-12-01']::date[]);
  assert m.carry_cents = 0, 'não mistura cartões';
  begin
    perform create_invoice_credit('cccccccc-cccc-4ccc-8ccc-cccccccccccc','2026-12-01','2026-12-25','2027-01-10','Invasão',10,'2026-12-20');
    raise exception 'permitiu crédito cross-tenant';
  exception when insufficient_privilege then null;
  end;
end;
$$;
-- Corrigir, excluir, e registrar um segundo crédito são operações independentes.
update invoice_credits set amount_cents = 20000 where description = 'Estorno integral';
do $$ begin
  assert (select carry_cents from invoice_balances where reference_month = '2026-12-01') = 10000;
end $$;
select create_invoice_credit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2026-12-01','2026-12-25','2027-01-10','Segundo crédito',5000,'2026-12-22');
do $$ begin
  assert (select carry_cents from invoice_balances where reference_month = '2026-12-01') = 15000;
end $$;
delete from invoice_credits where description = 'Segundo crédito';
update invoice_credits set amount_cents = 25000 where description = 'Estorno integral';
update invoices set status = 'paid' where reference_month = '2026-12-01';
update invoice_credits set amount_cents = 1 where description = 'Estorno integral';
do $$ begin
  assert (select amount_cents from invoice_credits where description = 'Estorno integral') = 25000, 'crédito em fatura paga não editável';
end $$;
update invoices set status = 'open' where reference_month = '2026-12-01';
-- Crédito em fatura inicialmente vazia cria a capa e não gera receita.
select create_invoice_credit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','2027-01-01','2027-01-25','2027-02-10','Crédito sem compra',1234,'2027-01-20');
do $$ begin
  assert (select total_cents from invoice_balances where card_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 0;
  assert (select carry_cents from invoice_balances where card_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 1234;
  assert (select count(*) from incomes) = 0;
end $$;
delete from invoice_credits where description = 'Crédito sem compra';
-- Usuário distinto não vê créditos ou saldos alheios.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
begin
  assert (select count(*) from invoice_credits) = 0;
  assert (select count(*) from invoice_balances) = 0;
end;
$$;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select delete_expense_atomic('dddddddd-dddd-4ddd-8ddd-dddddddddddd',false);
do $$
begin
  assert (select count(*) from invoice_credits) = 1, 'excluir compra não apaga estorno';
  assert (select carry_cents from invoice_balances where reference_month = '2026-12-01') = 25000;
end;
$$;
rollback;
