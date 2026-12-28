import { countPrimes } from "my-native";

export async function primesBelowOneMillion(): Promise<number> {
  return countPrimes(1_000_000);
}

/** `signal` comes from an `AbortController`. */
export async function manyPrimes(signal: AbortSignal): Promise<number> {
  return countPrimes(50_000_000, { signal });
}
