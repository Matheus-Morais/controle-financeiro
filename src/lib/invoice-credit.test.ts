import { describe, expect, it } from "vitest";
import { invoiceCreditSchema } from "./invoice-credit";

const valid = {
  cardId: "11111111-1111-4111-8111-111111111111",
  month: "2026-12-01",
  description: " Estorno ",
  postedDate: "2026-12-20",
  amount: "1.234,56",
};

describe("invoiceCreditSchema", () => {
  it("converte um crédito para centavos positivos, sem modificar o gasto original", () => {
    expect(invoiceCreditSchema.parse(valid)).toMatchObject({ amount: 123456, description: "Estorno" });
    expect(invoiceCreditSchema.parse({ ...valid, amount: "12.50" }).amount).toBe(1250);
    expect(invoiceCreditSchema.parse({ ...valid, amount: "12,50" }).amount).toBe(1250);
  });
  it.each(["0", "-50", "Infinity", "1e3", "1,234", "0,001", "9999999999"])("rejeita o valor %s", (amount) => {
    expect(invoiceCreditSchema.safeParse({ ...valid, amount }).success).toBe(false);
  });
  it("rejeita datas e competências inexistentes", () => {
    expect(invoiceCreditSchema.safeParse({ ...valid, postedDate: "2026-02-30" }).success).toBe(false);
    expect(invoiceCreditSchema.safeParse({ ...valid, month: "2026-13-01" }).success).toBe(false);
  });
});
