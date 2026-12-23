import {
  AlertTriangle,
  ArrowLeft,
  ChefHat,
  Clock3,
  LoaderCircle,
  PackageSearch,
  Plus,
  ScanBarcode,
  Search,
  Zap,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { labelAllowed, useVegetarianOnly, vegetarianOnly } from '../diet-choice';
import { rankUsuals, type UsualSuggestion } from '../memory';
import { rankFoodResults } from '../food-catalog/rank-results';
import type { CatalogFood } from '../food-catalog/types';
import {
  loadUsdaCatalog,
  menuFoodToCatalog,
  searchLocalCatalog,
  type LocalCatalogResults,
} from '../food-catalog/search';
import {
  restaurantById,
  restaurants,
  stapleFoods,
} from '../breakdown/data';
import type { BreakdownFood } from '../breakdown/types';
import {
  createNutritionSnapshot,
  type FareState,
  type Food,
  type MealSlot,
  type Nutrition,
  type NutritionProvenance,
  type SavedMeal,
} from '../model';
import {
  OpenFoodFactsClient,
  OpenFoodFactsRateLimitError,
  type OpenFoodFactsProduct,
} from '../open-food-facts';
import {
  FatSecretClient,
  FatSecretUnavailableError,
  fatSecretFoodToCatalog,
} from '../fatsecret';
import { addNutrition, scaleNutrition } from '../nutrition';
import { firebaseAuth } from '../firebase';
import type { FareStore } from '../store';
import {
  BottomSheet,
  EmptyState,
  Panel,
  SegmentedControl,
  SourceBadge,
} from '../ui';
import { BarcodeScanner } from './BarcodeScanner';
import { ServingAmount } from './ServingAmount';

type Lane = 'usuals' | 'search' | 'restaurants' | 'quick';
type LoadingKind = 'search' | 'barcode' | null;
type Selection =
  | { kind: 'food'; food: Food }
  | { kind: 'catalog'; item: CatalogFood };

const EMPTY_CATALOG: LocalCatalogResults = { menus: [], usda: [] };

export interface AddFoodSheetProps {
  open: boolean;
  onClose: () => void;
  state: FareState;
  store: FareStore;
  dateKey: string;
  defaultMealSlot: MealSlot;
  onToast: (message: string) => void;
}

const LANES = [
  { value: 'usuals', label: 'Usuals', icon: <Clock3 /> },
  { value: 'search', label: 'Search', icon: <Search /> },
  { value: 'restaurants', label: 'Menus', icon: <ChefHat /> },
  { value: 'quick', label: 'Calories', icon: <Zap /> },
] as const;

const MEAL_SLOTS: ReadonlyArray<{ value: MealSlot; label: string }> = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snacks' },
  { value: 'other', label: 'Other' },
];

const EMPTY_NUMBERS = {
  calories: '',
  proteinG: '',
  carbsG: '',
  fatG: '',
  saturatedFatG: '',
  fiberG: '',
  sugarG: '',
  sodiumMg: '',
};

const stack: CSSProperties = { display: 'grid', gap: 16 };
const compactStack: CSSProperties = { display: 'grid', gap: 10 };
const row: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  flexWrap: 'wrap',
};
const muted: CSSProperties = { color: 'var(--text-muted)', fontSize: 14, margin: 0 };

function nonNegative(raw: string): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function nutritionFromFields(fields: typeof EMPTY_NUMBERS): Nutrition {
  return {
    calories: nonNegative(fields.calories),
    proteinG: nonNegative(fields.proteinG),
    carbsG: nonNegative(fields.carbsG),
    fatG: nonNegative(fields.fatG),
    saturatedFatG: nonNegative(fields.saturatedFatG),
    fiberG: nonNegative(fields.fiberG),
    sugarG: nonNegative(fields.sugarG),
    sodiumMg: nonNegative(fields.sodiumMg),
  };
}

function catalogFromOpenFoodFacts(product: OpenFoodFactsProduct): CatalogFood {
  return {
    id: `off:${product.barcode}`,
    name: product.name,
    brand: product.brand,
    serving: product.serving,
    nutritionPerServing: product.nutritionPerServing,
    provenance: product.provenance,
    categories: product.categories,
    barcode: product.barcode,
    imageUrl: product.imageUrl,
    detail: product.nutriScore ? `Nutri-Score ${product.nutriScore}` : undefined,
  };
}

/** "2026-08-10" reads better as "August 2026". */
function monthOf(date?: string) {
  if (!date) return 'recently';
  return new Date(`${date.slice(0, 7)}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function formatAmount(value: number, digits = 0) {
  return value.toLocaleString(undefined, { maximumFractionDigits: digits });
}

function NutritionLine({ nutrition }: { nutrition: Nutrition }) {
  return (
    <div className="food-result__nutrition" aria-label="Nutrition summary">
      <span><strong>{formatAmount(nutrition.calories)}</strong> kcal</span>
      <span><strong>{formatAmount(nutrition.proteinG, 1)}g</strong> protein</span>
      <span><strong>{formatAmount(nutrition.carbsG, 1)}g</strong> carbs</span>
      <span><strong>{formatAmount(nutrition.fatG, 1)}g</strong> fat</span>
    </div>
  );
}

function ProvenanceNote({ provenance }: { provenance: NutritionProvenance }) {
  return (
    <details className="food-source-details">
      <summary>{provenance.dataQuality === 'partial' || provenance.dataQuality === 'insufficient' ? 'Where this comes from (some values are missing)' : 'Where this comes from'}</summary>
      <div style={compactStack}>
        <span>{provenance.providerName}</span>
        {provenance.warnings.map((warning) => <p key={warning} style={muted}>{warning}</p>)}
        {provenance.sourceUrl ? <a className="text-button" href={provenance.sourceUrl} target="_blank" rel="noreferrer">View source</a> : null}
      </div>
    </details>
  );
}

function FoodResult({
  name,
  brand,
  servingLabel,
  nutrition,
  provenance,
  detail,
  onSelect,
}: {
  name: string;
  brand?: string;
  servingLabel: string;
  nutrition: Nutrition;
  provenance: NutritionProvenance;
  detail?: string;
  onSelect: () => void;
}) {
  return (
    <div className="food-result">
      <div>
        <div className="food-result__name">{name}</div>
        <div className="food-result__brand">
          {[brand, servingLabel, detail].filter(Boolean).join(', ')}
        </div>
        <NutritionLine nutrition={nutrition} />
        <span className="food-result__source">{provenance.kind === 'usda' ? '' : provenance.providerName}{provenance.dataQuality === 'partial' || provenance.dataQuality === 'insufficient' ? ', some values missing' : ''}</span>
      </div>
      <div className="food-result__actions">
        <button type="button" className="button button--secondary button--small" aria-label={`Add ${name}`} onClick={onSelect}>
          Add
        </button>
      </div>
    </div>
  );
}

function servesOfficialData(items: readonly BreakdownFood[]): boolean {
  return items[0]?.sourceType === 'restaurant-official';
}

function formatMenuKcal(food: BreakdownFood): string {
  return Math.round(food.nutrition.calories).toLocaleString();
}

function mealNutrition(meal: SavedMeal): Nutrition {
  return addNutrition(...meal.items.map((item) =>
    scaleNutrition(item.snapshot.nutritionPerServing, item.servings),
  ));
}

function shouldAutoFocusSearch() {
  // On touch devices auto-focus pops the keyboard mid sheet animation, so only desktop pointers get it.
  return typeof window !== 'undefined'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function friendlyApiError(error: unknown) {
  if (!navigator.onLine) return 'You’re offline. Everyday foods, menus and your usuals still work.';
  if (error instanceof OpenFoodFactsRateLimitError) {
    return `Too many searches in a row. Try again in ${Math.max(1, Math.ceil(error.retryAfterMs / 1_000))} seconds.`;
  }
  if (error instanceof FatSecretUnavailableError) {
    return 'Brand search isn’t available.';
  }
  if (error instanceof RangeError) return error.message;
  return 'Packaged food search isn’t answering. Try again, or enter the calories yourself.';
}

export function AddFoodSheet({
  open,
  onClose,
  state,
  store,
  dateKey,
  defaultMealSlot,
  onToast,
}: AddFoodSheetProps) {
  const apiRef = useRef<OpenFoodFactsClient | null>(null);
  if (!apiRef.current) apiRef.current = new OpenFoodFactsClient();
  const brandApiRef = useRef<FatSecretClient | null>(null);
  if (!brandApiRef.current) {
    brandApiRef.current = new FatSecretClient({
      getIdToken: async () => firebaseAuth.currentUser?.getIdToken(),
    });
  }

  const requestRef = useRef<AbortController | null>(null);
  const [lane, setLane] = useState<Lane>('usuals');
  const [mealSlot, setMealSlot] = useState<MealSlot>(defaultMealSlot);
  const [query, setQuery] = useState('');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [apiQuery, setApiQuery] = useState('');
  const [apiProducts, setApiProducts] = useState<readonly OpenFoodFactsProduct[]>([]);
  const [brandQuery, setBrandQuery] = useState('');
  const [brandFoods, setBrandFoods] = useState<readonly CatalogFood[]>([]);
  const [searchNote, setSearchNote] = useState<string>();
  const [loading, setLoading] = useState<LoadingKind>(null);
  const [error, setError] = useState<string>();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [servings, setServings] = useState(1);
  const [note, setNote] = useState('');
  const [catalogReady, setCatalogReady] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickFields, setQuickFields] = useState({ ...EMPTY_NUMBERS });
  const [menuId, setMenuId] = useState<string>();
  const [menuQuery, setMenuQuery] = useState('');

  const localUsuals = useMemo(() => rankUsuals(state, {
    dateKey,
    mealSlot,
    minuteOfDay: new Date().getHours() * 60 + new Date().getMinutes(),
    limit: 10,
  }), [dateKey, mealSlot, state]);

  const hasUsuals = useRef(false);
  hasUsuals.current = localUsuals.length > 0;
  const vegetarian = useVegetarianOnly();

  const localResults = useMemo(() => {
    if (!query.trim()) return [];
    return rankUsuals(state, {
      dateKey,
      mealSlot,
      minuteOfDay: new Date().getHours() * 60 + new Date().getMinutes(),
      query,
      limit: 20,
    });
  }, [dateKey, mealSlot, query, state]);

  const catalogHits = useMemo(() => {
    if (!catalogReady || catalogQuery.trim().length < 2) return EMPTY_CATALOG;
    return searchLocalCatalog(catalogQuery, { limit: 12 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the food choice changes what a search returns
  }, [catalogReady, catalogQuery, vegetarian]);

  const searchResults = useMemo(() => rankFoodResults(query, localResults, [
    ...(catalogQuery.trim() === query.trim() ? [...catalogHits.menus, ...catalogHits.usda] : []),
    ...(brandQuery === query.trim() ? brandFoods : []),
    ...(apiQuery === query.trim() ? apiProducts.map(catalogFromOpenFoodFacts) : []),
  ]), [query, catalogQuery, localResults, catalogHits, brandQuery, brandFoods, apiQuery, apiProducts]);

  const selectedRestaurant = restaurantById(menuId);
  const restaurantFoods = useMemo(() => {
    const all = menuId === 'pantry' ? stapleFoods() : selectedRestaurant?.items ?? [];
    const needle = menuQuery.trim().toLowerCase();
    if (!needle) return all;
    return all.filter((food) =>
      food.name.toLowerCase().includes(needle)
      || food.category.toLowerCase().includes(needle)
      || (food.aliases ?? []).some((alias) => alias.toLowerCase().includes(needle)),
    );
  }, [menuId, menuQuery, selectedRestaurant, vegetarian]);
  const restaurantCategories = useMemo(() => {
    const groups = new Map<string, BreakdownFood[]>();
    for (const food of restaurantFoods) {
      const list = groups.get(food.category) ?? [];
      list.push(food);
      groups.set(food.category, list);
    }
    const preferred = menuId === 'pantry' ? [] : selectedRestaurant?.categories ?? [];
    const ordered: Array<[string, BreakdownFood[]]> = [];
    for (const category of preferred) {
      const foods = groups.get(category);
      if (foods) ordered.push([category, foods]);
    }
    for (const [category, foods] of groups) {
      if (!preferred.includes(category)) ordered.push([category, foods]);
    }
    return ordered;
  }, [menuId, restaurantFoods, selectedRestaurant]);

  useEffect(() => {
    const handle = window.setTimeout(() => setCatalogQuery(query), 160);
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    if (open) {
      setMealSlot(defaultMealSlot);
      setLane(hasUsuals.current ? 'usuals' : 'search');
      setSelection(undefined);
      setError(undefined);
      setServings(1);
      setNote('');
      setMenuId(undefined);
      setMenuQuery('');
      void loadUsdaCatalog().then(() => setCatalogReady(true));
      return;
    }
    requestRef.current?.abort();
    requestRef.current = null;
    setScannerOpen(false);
    setLoading(null);
  }, [defaultMealSlot, open]);

  useEffect(() => () => requestRef.current?.abort(), []);

  function closeSheet() {
    requestRef.current?.abort();
    requestRef.current = null;
    setScannerOpen(false);
    setSelection(undefined);
    setLoading(null);
    onClose();
  }

  function beginFood(food: Food) {
    setSelection({ kind: 'food', food });
    setServings(1);
    setNote('');
    setError(undefined);
  }

  function beginCatalog(item: CatalogFood) {
    setSelection({ kind: 'catalog', item });
    setServings(1);
    setNote('');
    setError(undefined);
  }

  function logMeal(meal: SavedMeal) {
    if (meal.items.some((item) => !labelAllowed(item.snapshot.name, item.snapshot.brand))) {
      setError('That meal has meat or fish in it, and Settings is on vegetarian foods only.');
      return;
    }
    const entries = store.logMeal(meal, { dateKey, mealSlot });
    if (entries.length === 0) {
      setError('That meal has no foods in it.');
      return;
    }
    onToast(`${meal.name} added to ${mealSlot}.`);
    closeSheet();
  }

  function selectUsual(suggestion: UsualSuggestion) {
    if (suggestion.food) beginFood(suggestion.food);
    else if (suggestion.meal) logMeal(suggestion.meal);
  }

  async function searchDatabase(event: FormEvent) {
    event.preventDefault();
    const submitted = query.trim();
    if (submitted.length < 2) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading('search');
    setError(undefined);
    setSearchNote(undefined);
    try {
      const [brandOutcome, offOutcome] = await Promise.allSettled([
        brandApiRef.current!.searchOnSubmit(submitted, { limit: 8, signal: controller.signal }).then((result) => {
          if (!controller.signal.aborted) {
            setBrandQuery(submitted);
            setBrandFoods(result.foods.map((food) => fatSecretFoodToCatalog(food, new Date().toISOString())));
          }
          return result;
        }),
        apiRef.current!.searchOnSubmit(submitted, { limit: 12, signal: controller.signal }).then((result) => {
          if (!controller.signal.aborted) {
            setApiQuery(submitted);
            setApiProducts(result.products);
          }
          return result;
        }),
      ]);
      if (controller.signal.aborted) return;
      const unavailable = offOutcome.status === 'rejected'
        || (brandOutcome.status === 'rejected' && !(brandOutcome.reason instanceof FatSecretUnavailableError));
      if (unavailable) {
        setSearchNote('Packaged foods couldn’t be searched just now. Try again in a moment.');
      } else {
        const brandCount = brandOutcome.status === 'fulfilled' ? brandOutcome.value.foods.length : 0;
        const offCount = offOutcome.status === 'fulfilled' ? offOutcome.value.products.length : 0;
        if (brandCount + offCount === 0) setSearchNote('No packaged foods matched. Try another name, or enter the calories yourself.');
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(null);
      }
    }
  }

  const lookupBarcode = useCallback(async (barcode: string) => {
    setScannerOpen(false);
    setLane('search');
    setError(undefined);

    const saved = state.foods.find((food) => !food.deleted && food.barcode === barcode);
    if (saved) {
      beginFood(saved);
      onToast('You’ve logged this one before.');
      return;
    }

    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading('barcode');
    try {
      const product = await apiRef.current!.lookupBarcode(barcode, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!product) {
        setError(vegetarianOnly() ? 'That product isn’t listed, or isn’t vegetarian. You can enter its calories instead.' : 'That product isn’t listed. You can enter its calories instead.');
        setLane('quick');
        return;
      }
      beginCatalog(catalogFromOpenFoodFacts(product));
    } catch (nextError) {
      if (!controller.signal.aborted) setError(friendlyApiError(nextError));
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(null);
      }
    }
  }, [onToast, state.foods]);

  function confirmFood() {
    if (!selection) return;
    const count = servings;
    if (!Number.isFinite(count) || count <= 0) {
      setError('Pick an amount above zero.');
      return;
    }

    let food: Food | undefined;
    if (selection.kind === 'food') {
      food = selection.food;
    } else {
      const item = selection.item;
      food = state.foods.find((candidate) =>
        !candidate.deleted && (
          Boolean(item.barcode && candidate.barcode === item.barcode)
          || Boolean(
            item.provenance.externalId
            && candidate.provenance.kind === item.provenance.kind
            && candidate.provenance.externalId === item.provenance.externalId
          )
        ),
      );
      food ??= store.addFood({
        name: item.name,
        brand: item.brand,
        aliases: [...(item.aliases ?? []), ...item.categories.slice(0, 6)],
        imageUrl: item.imageUrl,
        barcode: item.barcode,
        serving: {
          ...item.serving,
          quantity: Math.max(0.000001, item.serving.quantity),
        },
        nutritionPerServing: item.nutritionPerServing,
        provenance: item.provenance,
        pinned: false,
      });
    }

    if (!food) {
      setError('That couldn’t be saved. Try again.');
      return;
    }
    const entry = store.logFood(food, {
      dateKey,
      mealSlot,
      servings: count,
      note: note.trim() || undefined,
    });
    if (!entry) {
      setError('That couldn’t be saved. Try again.');
      return;
    }
    onToast(`${food.name} added to ${mealSlot}.`);
    closeSheet();
  }

  function submitQuickAdd(event: FormEvent) {
    event.preventDefault();
    const nutrition = nutritionFromFields(quickFields);
    if (nutrition.calories <= 0) {
      setError('Enter the calories.');
      return;
    }
    const hasMacros = nutrition.proteinG > 0 || nutrition.carbsG > 0 || nutrition.fatG > 0;
    const warnings = hasMacros ? [] : ['Only calories were entered.'];
    const name = quickName.trim() || 'Quick add';
    if (!labelAllowed(name)) {
      setError('That name has meat or fish in it, and Settings is on vegetarian foods only.');
      return;
    }
    const entry = store.addEntry({
      dateKey,
      consumedAt: new Date().toISOString(),
      mealSlot,
      origin: 'quick-add',
      snapshot: createNutritionSnapshot({
        name,
        serving: { quantity: 1, unit: 'entry', label: '1 entry' },
        servings: 1,
        nutritionPerServing: nutrition,
        nutrition,
        provenance: {
          kind: 'manual',
          providerName: 'Entered by you',
          dataQuality: hasMacros ? 'complete' : 'partial',
          warnings,
        },
      }),
    });
    if (!entry) {
      setError('That couldn’t be saved. Try again.');
      return;
    }
    onToast(`${name} added to ${mealSlot}.`);
    closeSheet();
  }

  const selectedName = selection?.kind === 'food' ? selection.food.name : selection?.item.name;
  const selectedBrand = selection?.kind === 'food' ? selection.food.brand : selection?.item.brand;
  const selectedServing = selection?.kind === 'food' ? selection.food.serving : selection?.item.serving;
  const selectedNutrition = selection?.kind === 'food'
    ? selection.food.nutritionPerServing
    : selection?.item.nutritionPerServing;
  const selectedProvenance = selection?.kind === 'food'
    ? selection.food.provenance
    : selection?.item.provenance;
  const servingCount = servings;

  function renderSuggestion(suggestion: UsualSuggestion) {
    const nutrition = suggestion.food
      ? suggestion.food.nutritionPerServing
      : suggestion.meal
        ? mealNutrition(suggestion.meal)
        : undefined;
    if (!nutrition) return null;
    return (
      <FoodResult
        key={`${suggestion.kind}-${suggestion.id}`}
        name={suggestion.name}
        brand={suggestion.brand}
        servingLabel={suggestion.kind === 'meal' ? `${suggestion.meal?.items.length ?? 0} foods` : suggestion.food?.serving.label ?? '1 serving'}
        nutrition={nutrition}
        provenance={suggestion.food?.provenance ?? {
          kind: 'saved-meal',
          providerName: 'Saved meal',
          dataQuality: 'complete',
          warnings: [],
        }}
        detail={suggestion.timesLogged > 0 ? `logged ${suggestion.timesLogged} ${suggestion.timesLogged === 1 ? 'time' : 'times'}` : undefined}
        onSelect={() => selectUsual(suggestion)}
      />
    );
  }

  function nutritionFields(
    values: typeof EMPTY_NUMBERS,
    setValues: (values: typeof EMPTY_NUMBERS) => void,
  ) {
    const fields: Array<{ key: keyof typeof EMPTY_NUMBERS; label: string; suffix: string; required?: boolean }> = [
      { key: 'calories', label: 'Calories', suffix: 'kcal', required: true },
      { key: 'proteinG', label: 'Protein', suffix: 'g' },
      { key: 'carbsG', label: 'Carbs', suffix: 'g' },
      { key: 'fatG', label: 'Fat', suffix: 'g' },
      { key: 'fiberG', label: 'Fiber', suffix: 'g' },
      { key: 'sugarG', label: 'Sugar', suffix: 'g' },
      { key: 'saturatedFatG', label: 'Saturated fat', suffix: 'g' },
      { key: 'sodiumMg', label: 'Sodium', suffix: 'mg' },
    ];
    return fields.map((field) => (
      <label className="field" key={field.key}>
        <span className="field__label">{field.label}{field.required ? '' : ' (optional)'}</span>
        <span className="input-shell">
          <input
            className="input"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            required={field.required}
            value={values[field.key]}
            onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
          />
          <span className="input-affix">{field.suffix}</span>
        </span>
      </label>
    ));
  }

  const sheetTitle = selection ? 'Choose the amount' : 'Add food';
  const sheetDescription = selection
    ? selectedName
    : undefined;

  return (
    <>
      <BottomSheet
        open={open}
        onClose={closeSheet}
        title={sheetTitle}
        description={sheetDescription}
        width="large"
        className="add-food-sheet"
        footer={selection && selectedNutrition ? <button type="button" className="button button--primary button--large button--full" onClick={confirmFood}>
          Add {formatAmount(scaleNutrition(selectedNutrition, servingCount).calories)} kcal to {mealSlot}
        </button> : undefined}
      >
        {selection && selectedServing && selectedNutrition && selectedProvenance ? (
          <div style={stack}>
            <button type="button" className="text-button" style={{ justifySelf: 'start' }} onClick={() => {
              setSelection(undefined);
              setError(undefined);
            }}>
              <ArrowLeft size={16} /> Back to foods
            </button>

            <Panel variant="outline" padding="default" style={stack}>
              <div>
                <h3 style={{ margin: 0, color: 'var(--text-strong)', fontSize: 20 }}>{selectedName}</h3>
                <p style={{ ...muted, marginTop: 3 }}>
                  {[selectedBrand, selectedServing.label].filter(Boolean).join(', ')}
                </p>
              </div>
              <ServingAmount
                value={servings}
                onChange={setServings}
                serving={selectedServing}
                nutrition={selectedNutrition}
              />
              <label className="field">
                <span className="field__label">Note <span className="field__optional">optional</span></span>
                <input className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder="After a run" />
              </label>
            </Panel>

            <label className="field">
              <span className="field__label">Add to</span>
              <select className="select" value={mealSlot} onChange={(event) => setMealSlot(event.target.value as MealSlot)}>
                {MEAL_SLOTS.map((meal) => <option key={meal.value} value={meal.value}>{meal.label}</option>)}
              </select>
            </label>
            <ProvenanceNote provenance={selectedProvenance} />
            {error ? <div className="notice notice--danger" role="alert"><AlertTriangle size={17} /> {error}</div> : null}
          </div>
        ) : (
          <div style={stack}>
            <label className="add-food-sheet__meal">
              <span>Add to</span>
              <select className="select" value={mealSlot} onChange={(event) => setMealSlot(event.target.value as MealSlot)}>
                {MEAL_SLOTS.map((meal) => <option key={meal.value} value={meal.value}>{meal.label}</option>)}
              </select>
            </label>

            <SegmentedControl
              value={lane}
              options={LANES}
              onChange={(next) => {
                setLane(next);
                setError(undefined);
              }}
              label="Add food method"
              className="add-food-sheet__tabs"
            />

            {error ? <div className="notice notice--danger" role="alert"><AlertTriangle size={17} /> {error}</div> : null}
            {loading === 'barcode' ? (
              <div className="notice" role="status"><LoaderCircle className="spin" size={17} /> Looking up barcode…</div>
            ) : null}

            {lane === 'usuals' ? (
              <div className="add-food-sheet__results">
                <div style={{ ...row, marginBottom: 6 }}>
                  <div>
                    <strong style={{ color: 'var(--text-strong)' }}>What you usually have</strong>
                  </div>
                </div>
                {localUsuals.length > 0 ? localUsuals.map(renderSuggestion) : (
                  <EmptyState
                    compact
                    icon={<Clock3 />}
                    title="Nothing here yet"
                    description="Foods you log often show up here."
                    action={<button type="button" className="button button--secondary button--small" onClick={() => setLane('search')}>Find a food</button>}
                  />
                )}
              </div>
            ) : null}

            {lane === 'search' ? (
              <div style={stack}>
                <form onSubmit={searchDatabase} style={compactStack}>
                  <div className="add-food-sheet__search">
                    <div className="input-shell">
                      <Search aria-hidden="true" />
                      <input
                        className="input"
                        value={query}
                        onChange={(event) => {
                          requestRef.current?.abort();
                          requestRef.current = null;
                          setLoading(null);
                          setQuery(event.target.value);
                          setError(undefined);
                          setSearchNote(undefined);
                        }}
                        aria-label="Search foods"
                        placeholder="Search foods or products"
                        autoComplete="off"
                        inputMode="search"
                        enterKeyHint="search"
                        autoFocus={shouldAutoFocusSearch()}
                      />
                      {query ? <button type="button" className="search-clear" aria-label="Clear search" onClick={() => {
                        requestRef.current?.abort(); requestRef.current = null; setLoading(null);
                        setQuery(''); setSearchNote(undefined); setError(undefined);
                      }}><X size={18} /></button> : null}
                    </div>
                  </div>
                  <div className="add-food-sheet__search-actions">
                    <button type="button" className="button button--secondary button--small" onClick={() => setScannerOpen(true)}>
                      <ScanBarcode size={17} /> Scan barcode
                    </button>
                    <button type="submit" className="button button--outline button--small" disabled={loading === 'search' || query.trim().length < 2}>
                      {loading === 'search' ? <LoaderCircle className="spin" size={17} /> : <Search size={17} />}
                      Search packaged foods
                    </button>
                  </div>

                </form>

                {query.trim() ? (
                  <section aria-label="Food search results" aria-busy={loading === 'search'}>
                    <div className="search-results-heading">
                      <strong>{searchResults.length} match{searchResults.length === 1 ? '' : 'es'}</strong>
                    </div>
                    {searchResults.map((result) => result.kind === 'usual'
                      ? renderSuggestion(result.suggestion)
                      : <FoodResult key={result.key} name={result.item.name} brand={result.item.brand}
                          servingLabel={result.item.serving.label} nutrition={result.item.nutritionPerServing}
                          provenance={result.item.provenance} onSelect={() => beginCatalog(result.item)} />)}
                    {!searchResults.length && loading !== 'search' ? <EmptyState compact icon={<PackageSearch />}
                      title="No matches" description="Try Search packaged foods, a shorter name, or enter the calories yourself."
                      action={<button type="button" className="button button--secondary" onClick={() => setLane('quick')}>Enter calories</button>} /> : null}
                    {loading === 'search' ? <p style={muted} role="status">Searching packaged foods…</p> : null}
                    {searchNote ? <p style={muted} role="status">{searchNote}</p> : null}
                  </section>
                ) : (
                  <EmptyState compact icon={<PackageSearch />} title="Search for a food, brand or restaurant" description="Or scan the barcode on a package." />
                )}
              </div>
            ) : null}

            {lane === 'restaurants' ? (
              <div className="add-food-sheet__results">
                {!menuId ? (
                  <div className="picker-menu">
                    <p style={muted}>Chain menus use each restaurant’s own nutrition guide. The Indian menu is an estimate of typical portions.</p>
                    <div className="restaurant-tiles">
                      {restaurants().map((candidate) => (
                        <button type="button" key={candidate.id} className="restaurant-tile" onClick={() => { setMenuId(candidate.id); setMenuQuery(''); }}>
                          <span className="restaurant-tile__icon"><ChefHat /></span>
                          <strong>{candidate.name}</strong>
                          <span>{candidate.items.length} items{servesOfficialData(candidate.items) ? '' : ', estimates'}</span>
                        </button>
                      ))}
                      <button type="button" className="restaurant-tile restaurant-tile--alt" onClick={() => { setMenuId('pantry'); setMenuQuery(''); }}>
                        <span className="restaurant-tile__icon"><PackageSearch /></span>
                        <strong>Everyday foods</strong>
                        <span>{stapleFoods().length} items</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="picker-menu">
                    <button type="button" className="text-button" style={{ justifySelf: 'start' }} onClick={() => { setMenuId(undefined); setMenuQuery(''); }}>
                      <ArrowLeft size={16} /> All restaurants
                    </button>
                    <div style={{ ...row, marginBottom: 2 }}>
                      <div>
                        <strong style={{ color: 'var(--text-strong)' }}>{menuId === 'pantry' ? 'Everyday foods' : selectedRestaurant?.name}</strong>
                        <p style={muted}>
                          {menuId === 'pantry'
                            ? 'Typical portions, from USDA data.'
                            : servesOfficialData(selectedRestaurant?.items ?? [])
                              ? `From their nutrition guide, checked ${monthOf(selectedRestaurant?.lastVerified)}`
                              : 'Estimates for typical portions'}
                        </p>
                      </div>
                      <SourceBadge
                        source={menuId === 'pantry' ? 'database' : servesOfficialData(selectedRestaurant?.items ?? []) ? 'verified' : 'estimated'}
                        label={`${restaurantFoods.length} items`}
                      />
                    </div>
                    <label className="field">
                      <span className="field__label">Find on this menu</span>
                      <input
                        className="input"
                        value={menuQuery}
                        onChange={(event) => setMenuQuery(event.target.value)}
                        placeholder="Rice, salad, guacamole"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                    </label>
                    {restaurantCategories.length > 0 ? restaurantCategories.map(([category, foods]) => (
                      <section className="picker-group" key={category}>
                        <h4 className="picker-group__title">{category}</h4>
                        <div className="picker-group__items">
                          {foods.map((food) => (
                            <button
                              type="button"
                              className="picker-item"
                              key={food.id}
                              onClick={() => beginCatalog(menuFoodToCatalog(food))}
                            >
                              <span className="picker-item__copy">
                                <strong>{food.name}</strong>
                                <span>{food.servingLabel}, {Math.round(food.nutrition.proteinG)} g protein</span>
                              </span>
                              <span className="picker-item__value">{formatMenuKcal(food)} kcal</span>
                              <span className="picker-item__add" aria-hidden="true"><Plus /></span>
                            </button>
                          ))}
                        </div>
                      </section>
                    )) : (
                      <EmptyState compact icon={<Search />} title="Not on this menu" description="Try another word or another restaurant." />
                    )}
                  </div>
                )}
              </div>
            ) : null}

            {lane === 'quick' ? (
              <form style={stack} onSubmit={submitQuickAdd}>
                <Panel variant="soft" padding="compact">
                  <p style={muted}>Know the calories already? Enter them here. The rest is optional.</p>
                </Panel>
                <label className="field">
                  <span className="field__label">Name <span className="field__optional">optional</span></span>
                  <input className="input" value={quickName} onChange={(event) => setQuickName(event.target.value)} placeholder="Quick add" />
                </label>
                <div className="form-grid">{nutritionFields(quickFields, setQuickFields)}</div>
                <button type="submit" className="button button--primary button--large button--full">Add to {mealSlot}</button>
              </form>
            ) : null}
          </div>
        )}
      </BottomSheet>

      <BarcodeScanner
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={lookupBarcode}
      />
    </>
  );
}
