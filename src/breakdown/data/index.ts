/**
 * Breakdown's food catalog registry.
 *
 * Restaurant datasets are curated from official published nutrition guides;
 * generic staples carry USDA-derived values; dish templates reconstruct
 * dishes from likely ingredients and are always labelled low confidence.
 */

import { isOvoLactoFood } from '../../diet';
import { vegetarianOnly } from '../../diet-choice';
import { createId } from '../../model';
import type {
  BreakdownFood,
  DishTemplate,
  MealComponent,
  Restaurant,
} from '../types';
import { CAVA } from './cava';
import { CHIPOTLE } from './chipotle';
import { GENERIC_FOODS as GENERIC_FOOD_SOURCE, DISH_TEMPLATES as DISH_TEMPLATE_SOURCE } from './generic';
import { INDIAN } from './indian';
import { SALATA } from './salata';
import { SUBWAY } from './subway';
import MEAT_AND_FISH from './meat.json';

function foodText(food: Pick<BreakdownFood, 'name' | 'aliases'>): string {
  return [food.name, ...(food.aliases ?? [])].join(' ');
}

function offerFood(food: BreakdownFood): boolean {
  return isOvoLactoFood(foodText(food));
}

export const GENERIC_FOODS: readonly BreakdownFood[] = GENERIC_FOOD_SOURCE.filter(offerFood);

export const DISH_TEMPLATES: readonly DishTemplate[] = DISH_TEMPLATE_SOURCE.filter((template) =>
  isOvoLactoFood([template.name, template.description, ...(template.aliases ?? [])].join(' ')),
);

export const RESTAURANTS: readonly Restaurant[] = [
  SALATA,
  CAVA,
  CHIPOTLE,
  SUBWAY,
  INDIAN,
].map((restaurant) => ({
  ...restaurant,
  items: restaurant.items.filter(offerFood),
}));

const ALL_RESTAURANTS: readonly Restaurant[] = [SALATA, CAVA, CHIPOTLE, SUBWAY, INDIAN].map((restaurant) => ({
  ...restaurant,
  items: [
    ...((MEAT_AND_FISH as unknown as Record<string, BreakdownFood[]>)[restaurant.id] ?? []),
    ...restaurant.items,
  ],
}));

/** The menus to offer, with meat and fish unless the person asked for vegetarian foods only. */
export function restaurants(): readonly Restaurant[] {
  return vegetarianOnly() ? RESTAURANTS : ALL_RESTAURANTS;
}

export function stapleFoods(): readonly BreakdownFood[] {
  return vegetarianOnly() ? GENERIC_FOODS : GENERIC_FOOD_SOURCE;
}

function indexFoods(menus: readonly Restaurant[], staples: readonly BreakdownFood[]) {
  const index = new Map<string, BreakdownFood>();
  for (const restaurant of menus) {
    for (const item of restaurant.items) index.set(item.id, item);
  }
  for (const item of staples) index.set(item.id, item);
  return index;
}

const vegetarianIndex = indexFoods(RESTAURANTS, GENERIC_FOODS);
let fullIndex: Map<string, BreakdownFood> | undefined;

function foodIndex(): Map<string, BreakdownFood> {
  if (vegetarianOnly()) return vegetarianIndex;
  fullIndex ??= indexFoods(ALL_RESTAURANTS, GENERIC_FOOD_SOURCE);
  return fullIndex;
}

export function restaurantById(id: string | undefined): Restaurant | undefined {
  return restaurants().find((restaurant) => restaurant.id === id);
}

export function foodById(id: string): BreakdownFood | undefined {
  return foodIndex().get(id);
}

export function allFoods(): readonly BreakdownFood[] {
  return [...foodIndex().values()];
}

/**
 * Foods a search should consider, in-context restaurant first so its menu
 * wins over generic equivalents.
 */
export function searchPool(restaurantId?: string): readonly BreakdownFood[] {
  const restaurant = restaurantById(restaurantId);
  if (!restaurant) return [...GENERIC_FOODS];
  return [...restaurant.items, ...GENERIC_FOODS];
}

/**
 * Expands a dish template into meal components, scaled by how many servings
 * of the dish were requested. The underlying values are USDA-derived, but the
 * dish composition itself is a guess, so every expanded component is
 * downgraded to a low-confidence reconstruction.
 */
export function expandTemplate(template: DishTemplate, multiplier = 1): MealComponent[] {
  const safeMultiplier = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  const components: MealComponent[] = [];
  for (const part of template.components) {
    const food = foodById(part.foodId);
    if (!food) continue;
    components.push({
      id: createId('comp'),
      quantity: Math.round(part.quantity * safeMultiplier * 100) / 100,
      food: {
        ...food,
        sourceType: 'reconstruction',
        confidence: 'low',
        sourceName: `Likely-ingredient estimate for ${template.name}`,
      },
    });
  }
  return components;
}
