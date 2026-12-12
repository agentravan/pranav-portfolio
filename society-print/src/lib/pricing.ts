export type Rates = { bw_rate: number; color_rate: number; binding_rate: number };

export const DEFAULT_RATES: Rates = { bw_rate: 2, color_rate: 10, binding_rate: 30 };

export function calcPrice(
  rates: Rates,
  o: { pages: number; copies: number; colorMode: "bw" | "color"; binding: boolean }
) {
  const perPage = Number(o.colorMode === "color" ? rates.color_rate : rates.bw_rate);
  const printCost = o.pages * o.copies * perPage;
  const bindingCost = o.binding ? Number(rates.binding_rate) * o.copies : 0;
  return { perPage, printCost, bindingCost, total: printCost + bindingCost };
}

export const sheetsNeeded = (pages: number, sides: "single" | "double", copies: number) =>
  (sides === "double" ? Math.ceil(pages / 2) : pages) * copies;

export const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);
