import { describe, expect, it } from "vitest";
import { expenseAmountInput, expenseTotalCents } from "./expense-entry";

describe("entrada de valor do gasto", () => {
  it("remove letras e preserva separadores monetários", () => {
    expect(expenseAmountInput("R$ 1.234,56abc")).toBe("1.234,56");
  });

  it("calcula o total em centavos quando informado o valor da parcela", () => {
    expect(expenseTotalCents("125,01", true, 4)).toBe(50004);
    expect(expenseTotalCents("125,01", false, 4)).toBe(12501);
  });

  it("não calcula total para quantidade inválida ou número inseguro", () => {
    expect(expenseTotalCents("10,00", true, 1)).toBe(0);
    expect(expenseTotalCents("10,00", true, 73)).toBe(0);
    expect(expenseTotalCents("999999999999999999", true, 4)).toBe(0);
  });
});
