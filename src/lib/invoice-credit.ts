import { z } from "zod";
import { parseBRLToCents } from "./money";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Data inválida.");

export const invoiceCreditSchema = z.object({
  cardId: z.string().uuid(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/),
  description: z.string().trim().min(1).max(120),
  postedDate: isoDate,
  amount: z.string().trim().regex(/^\d+(?:[.,]\d{1,2})?$|^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/)
    .transform(parseBRLToCents).pipe(z.number().int().min(1).max(99999999999)),
  creditId: z.string().uuid().optional(),
});
