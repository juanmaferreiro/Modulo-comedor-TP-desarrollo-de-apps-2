import { CURRENCY } from "../config";

// Contrato CORE §2: el dinero viaja como string decimal con dos decimales y moneda aparte. Nunca float.

export function toAmount(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function money(cents: number, currency: string = CURRENCY) {
  return { amount: toAmount(cents), currency };
}

export const AMOUNT_PATTERN = /^\d{1,9}(\.\d{1,2})?$/;

export function parseAmount(value: string) {
  if (!AMOUNT_PATTERN.test(value)) {
    throw new Error(`Monto invalido: ${value}`);
  }
  const [units, decimals = ""] = value.split(".");
  return Number(units) * 100 + Number(decimals.padEnd(2, "0"));
}
