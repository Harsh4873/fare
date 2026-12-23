import { useSyncExternalStore } from 'react';
import { isOvoLactoFood, isOvoLactoLabeledFood, isOvoLactoUsdaRecord } from './diet';

/**
 * Which foods Fare offers. The choice stays on this device and is made on the
 * first visit. A diary from before there was a choice was always vegetarian,
 * so no stored choice means vegetarian.
 */
export type FoodChoice = 'vegetarian' | 'any';

const KEY = 'fare-foods';
const listeners = new Set<() => void>();
let choice: FoodChoice | null | undefined;

function read(): FoodChoice | null {
  if (choice !== undefined) return choice;
  try {
    const stored = globalThis.localStorage?.getItem(KEY);
    choice = stored === 'any' || stored === 'vegetarian' ? stored : null;
  } catch {
    choice = null;
  }
  return choice;
}

export function foodChoiceMade(): boolean {
  return read() !== null;
}

export function vegetarianOnly(): boolean {
  return read() !== 'any';
}

export function chooseFoods(next: FoodChoice): void {
  choice = next;
  try {
    globalThis.localStorage?.setItem(KEY, next);
  } catch {
    // Without storage the choice still holds for this visit.
  }
  listeners.forEach((listener) => listener());
}

export function useVegetarianOnly(): boolean {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, vegetarianOnly);
}

export function textAllowed(value: string, options?: Parameters<typeof isOvoLactoFood>[1]): boolean {
  return !vegetarianOnly() || isOvoLactoFood(value, options);
}

export function labelAllowed(name: string, brand?: string): boolean {
  return !vegetarianOnly() || isOvoLactoLabeledFood(name, brand);
}

export function usdaAllowed(record: Parameters<typeof isOvoLactoUsdaRecord>[0]): boolean {
  return !vegetarianOnly() || isOvoLactoUsdaRecord(record);
}
