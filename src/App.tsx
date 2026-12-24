import {
  ArrowRightLeft,
  MoreHorizontal,
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Copy,
  Download,
  LoaderCircle,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Utensils,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AddFoodSheet } from './components/AddFoodSheet';
import { ServingAmount } from './components/ServingAmount';
import { SwipeRow } from './components/SwipeRow';
import { addDays, dateRange, fromDateKey, toDateKey } from './dates';
import { chooseFoods, labelAllowed, useVegetarianOnly } from './diet-choice';
import {
  createNutritionSnapshot,
  type FareState,
  type FoodEntry,
  type MealSlot,
  type Nutrition,
} from './model';
import { addNutrition, progressAgainstTargets, scaleNutrition, summarizeDay, summarizeWeek, visibleHistoryDateKeys } from './nutrition';
import { parseFareState, type FareStore, useFareStore } from './store';
import {
  BrandMark,
  BottomSheet,
  CircularProgress,
  EmptyState,
  IconButton,
  MacroBar,
  type MacroTone,
  Modal,
  Panel,
  SectionHeading,
  SegmentedControl,
  SourceBadge,
  Toast,
} from './ui';
import { useFareSync, type FareSync } from './useFareSync';

type Route = 'today' | 'history' | 'insights' | 'profile';

interface NavItem {
  id: Route;
  label: string;
  icon: LucideIcon;
}

const NAVIGATION: NavItem[] = [
  { id: 'today', label: 'Diary', icon: Utensils },
  { id: 'history', label: 'History', icon: CalendarDays },
  { id: 'insights', label: 'Insights', icon: BarChart3 },
  { id: 'profile', label: 'Settings', icon: SlidersHorizontal },
];

const MEALS: Array<{ id: MealSlot; label: string }> = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snack', label: 'Snacks' },
  { id: 'other', label: 'Other' },
];

function currentRoute(): Route {
  const value = window.location.hash.replace('#', '');
  if (value === 'usuals' || value === 'breakdown') return 'today';
  return NAVIGATION.some((item) => item.id === value) ? value as Route : 'today';
}

function setRoute(route: Route) {
  window.location.hash = route;
}

function formatDate(dateKey: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-US', options).format(fromDateKey(dateKey));
}

function formatNumber(value: number, digits = 0) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value);
}

function IntakeMacros({
  totals,
  targets,
  showGoals,
}: {
  totals: Nutrition;
  targets: FareState['targets'];
  showGoals: boolean;
}) {
  const rows: Array<{ label: string; tone: MacroTone; value: number; target: number; unit: string; withGoals?: boolean }> = [
    { label: 'Protein', tone: 'protein', value: totals.proteinG, target: targets.proteinG, unit: 'g' },
    { label: 'Carbs', tone: 'carbs', value: totals.carbsG, target: targets.carbsG, unit: 'g' },
    { label: 'Fat', tone: 'fat', value: totals.fatG, target: targets.fatG, unit: 'g' },
    { label: 'Fiber', tone: 'fiber', value: totals.fiberG, target: targets.fiberG, unit: 'g', withGoals: true },
    { label: 'Sodium', tone: 'sodium', value: totals.sodiumMg, target: targets.sodiumMg, unit: 'mg', withGoals: true },
  ];
  return (
    <div className="summary-card__macros">
      {rows.filter((row) => showGoals || !row.withGoals).map((row) => {
        const showTrack = showGoals && row.target > 0;
        return (
          <MacroBar
            key={row.label}
            label={row.label}
            tone={row.tone}
            value={row.value}
            target={row.target}
            showTrack={showTrack}
            valueLabel={showTrack
              ? `${formatNumber(row.value)} / ${formatNumber(row.target)} ${row.unit}`
              : `${formatNumber(row.value)} ${row.unit}`}
          />
        );
      })}
    </div>
  );
}

function downloadFile(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function csvEscape(value: string | number) {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportDiaryCsv(state: FareState) {
  const header = ['date', 'meal', 'food', 'brand', 'servings', 'serving', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'source'];
  const rows = state.entries
    .filter((entry) => !entry.deleted)
    .sort((left, right) => left.dateKey.localeCompare(right.dateKey) || left.consumedAt.localeCompare(right.consumedAt))
    .map((entry) => [
      entry.dateKey,
      entry.mealSlot,
      entry.snapshot.name,
      entry.snapshot.brand ?? '',
      entry.snapshot.servings,
      entry.snapshot.serving.label,
      entry.snapshot.nutrition.calories,
      entry.snapshot.nutrition.proteinG,
      entry.snapshot.nutrition.carbsG,
      entry.snapshot.nutrition.fatG,
      entry.snapshot.nutrition.fiberG,
      entry.snapshot.provenance.providerName,
    ].map(csvEscape).join(','));
  return [header.join(','), ...rows].join('\n');
}

function SyncPill({ sync, onClick }: { sync: FareSync; onClick: () => void }) {
  const label = sync.status === 'synced' ? 'Synced'
    : sync.status === 'syncing' ? 'Syncing'
      : sync.status === 'offline' ? 'Offline'
        : sync.status === 'signed-out' ? 'Saved here'
          : 'Sync issue';
  const accessible = sync.message ? `${label}. ${sync.message}` : label;
  return (
    <button type="button" className={`sync-pill sync-pill--${sync.status}`} onClick={onClick} title={sync.message} aria-label={accessible}>
      {sync.status === 'syncing' ? <LoaderCircle className="spin" /> : sync.status === 'offline' ? <CloudOff /> : <Cloud />}
      <span>{label}</span>
    </button>
  );
}

type Notify = (message: string, undo?: () => void) => void;

interface TodayViewProps {
  state: FareState;
  store: FareStore;
  dateKey: string;
  onDateChange: (date: string) => void;
  onAdd: (slot: MealSlot) => void;
  onEdit: (entry: FoodEntry) => void;
  onToast: Notify;
}

function TodayView({ state, store, dateKey, onDateChange, onAdd, onEdit, onToast }: TodayViewProps) {
  const [actionTarget, setActionTarget] = useState<{ ids: string[]; label: string }>();
  const actionEntries = state.entries.filter((entry) => !entry.deleted && actionTarget?.ids.includes(entry.id));
  const actionEntry = actionEntries.length === 1 ? actionEntries[0] : undefined;
  const summary = summarizeDay(state.entries, dateKey);
  const isToday = dateKey === toDateKey(new Date());
  const showGoals = state.settings.showMacroTargets;
  const calorieTarget = state.targets.calories;
  const calorieProgress = progressAgainstTargets(summary.totals, state.targets).calories;
  const overTarget = calorieProgress.over > 0;
  const calorieValueText = !showGoals
    ? `${formatNumber(summary.totals.calories)} calories logged`
    : calorieTarget <= 0
      ? `${formatNumber(summary.totals.calories)} calories logged. No calorie goal set.`
      : overTarget
        ? `${formatNumber(summary.totals.calories)} of ${formatNumber(calorieTarget)} calories, ${formatNumber(calorieProgress.over)} over your goal`
        : `${formatNumber(summary.totals.calories)} of ${formatNumber(calorieTarget)} calories, ${formatNumber(calorieProgress.remaining)} left`;
  const calorieDetail = !showGoals
    ? `${summary.entryCount} logged`
    : calorieTarget <= 0
      ? 'No calorie goal'
      : overTarget
        ? `${formatNumber(calorieProgress.over)} kcal over`
        : `${formatNumber(calorieProgress.remaining)} kcal left`;
  const yesterdayKey = addDays(dateKey, -1);

  function removeEntry(entry: FoodEntry) {
    store.deleteEntry(entry.id);
    setActionTarget(undefined);
    onToast(`${entry.snapshot.name} removed.`, () => store.restoreEntry(entry.id));
  }

  function moveTo(slot: MealSlot) {
    const previous = actionEntries.filter((entry) => entry.mealSlot !== slot);
    store.moveEntries(previous.map((entry) => entry.id), slot);
    setActionTarget(undefined);
    onToast(`Moved to ${MEALS.find((meal) => meal.id === slot)?.label.toLowerCase()}.`, () => {
      for (const entry of previous) store.updateEntry(entry.id, { mealSlot: entry.mealSlot });
    });
  }

  function copyYesterdaySlot(slot: MealSlot, label: string) {
    const copied = store.copyDay(yesterdayKey, dateKey, slot);
    const meal = label.toLowerCase();
    onToast(copied.length
      ? `Copied yesterday’s ${meal} (${copied.length} item${copied.length === 1 ? '' : 's'}).`
      : `No ${meal} logged yesterday.`);
  }

  return (
    <div className="page page-stack">
      <div className="date-toolbar">
        <IconButton label="Previous day" onClick={() => onDateChange(addDays(dateKey, -1))}><ChevronLeft /></IconButton>
        <button type="button" className="date-toolbar__label" aria-label={isToday ? undefined : 'Back to today'} onClick={() => onDateChange(toDateKey(new Date()))}>
          <span>{isToday ? 'Today' : formatDate(dateKey, { weekday: 'long' })}</span>
          <strong>{formatDate(dateKey, { month: 'long', day: 'numeric', year: 'numeric' })}</strong>
        </button>
        <IconButton label="Next day" onClick={() => onDateChange(addDays(dateKey, 1))}><ChevronRight /></IconButton>
      </div>

      <Panel variant="raised" padding="roomy" className="summary-card">
        <div className="summary-card__hero">
          <CircularProgress
            value={summary.totals.calories}
            max={showGoals ? calorieTarget : 0}
            over={showGoals && overTarget}
            accessibleName="Calories"
            valueText={calorieValueText}
            label={formatNumber(summary.totals.calories)}
            detail={calorieDetail}
          />
          <div className="summary-card__copy">
            <h2>{summary.entryCount ? `${summary.entryCount} item${summary.entryCount === 1 ? '' : 's'} logged` : 'Nothing logged yet'}</h2>
            <p>{summary.entryCount ? 'Tap a food to change its amount.' : 'Add a food to a meal below.'}</p>
          </div>
        </div>
        <IntakeMacros totals={summary.totals} targets={state.targets} showGoals={showGoals} />
      </Panel>

      {summary.entryCount > 0 ? <p className="diary-hint">Swipe a food left to delete it, or tap ••• to move or repeat it.</p> : null}
      <div className="meal-stack">
        {MEALS.map((meal) => {
          const entries = state.entries
            .filter((entry) => !entry.deleted && entry.dateKey === dateKey && entry.mealSlot === meal.id)
            .sort((left, right) => left.consumedAt.localeCompare(right.consumedAt));
          const yesterdayEntries = state.entries.filter((entry) =>
            !entry.deleted
            && entry.dateKey === yesterdayKey
            && entry.mealSlot === meal.id
            && labelAllowed(entry.snapshot.name, entry.snapshot.brand),
          );
          const total = addNutrition(...entries.map((entry) => entry.snapshot.nutrition));
          return (
            <section className="meal-section" key={meal.id}>
              <header className="meal-section__header">
                <div><h3 className="meal-section__title">{meal.label}</h3></div>
                <div className="meal-section__tools"><span className="meal-section__total">{formatNumber(total.calories)} kcal</span>
                  {entries.length > 0 ? <IconButton label={`Move all ${meal.label.toLowerCase()} foods`} size="small"
                    onClick={() => setActionTarget({ ids: entries.map((entry) => entry.id), label: `Move ${meal.label.toLowerCase()}` })}><ArrowRightLeft /></IconButton> : null}
                </div>
              </header>
              {entries.length > 0 && (
                <div className="meal-section__items">
                  {entries.map((entry) => (
                    <SwipeRow key={entry.id} name={entry.snapshot.name} onDelete={() => removeEntry(entry)}>
                    <article className="food-row food-row--interactive">
                      <button type="button" className="food-row__main" onClick={() => onEdit(entry)}>
                        <span className="food-row__icon"><Utensils /></span>
                        <span className="food-row__copy">
                          <span className="food-row__heading">
                            <strong className="food-row__title">{entry.snapshot.name}</strong>
                            <span className="food-row__value">{formatNumber(entry.snapshot.nutrition.calories)}<small> kcal</small></span>
                          </span>
                          <span className="food-row__detail">{entry.snapshot.brand ? `${entry.snapshot.brand}, ` : ''}{formatNumber(entry.snapshot.servings, 2)} × {entry.snapshot.serving.label}</span>
                          <span className="food-row__detail">{formatNumber(entry.snapshot.nutrition.proteinG)}g protein{entry.note ? `, ${entry.note}` : ''}</span>
                        </span>
                      </button>
                      <IconButton label={`Actions for ${entry.snapshot.name}`} size="small"
                        onClick={() => setActionTarget({ ids: [entry.id], label: entry.snapshot.name })}><MoreHorizontal /></IconButton>
                    </article>
                    </SwipeRow>
                  ))}
                </div>
              )}
              <footer className="meal-section__footer">
                <div className={`meal-section__actions${yesterdayEntries.length ? ' meal-section__actions--split' : ''}`}>
                  {yesterdayEntries.length > 0 ? (
                    <button
                      type="button"
                      className="meal-copy"
                      onClick={() => copyYesterdaySlot(meal.id, meal.label)}
                    >
                      <Copy /> Copy yesterday
                    </button>
                  ) : null}
                  <button type="button" className="meal-add" onClick={() => onAdd(meal.id)}><Plus /> Add to {meal.label.toLowerCase()}</button>
                </div>
              </footer>
            </section>
          );
        })}
      </div>
      <BottomSheet open={Boolean(actionTarget)} onClose={() => setActionTarget(undefined)} title={actionTarget?.label ?? 'Food actions'} width="small">
        <div className="entry-actions">
          <span className="field__label">Move to</span>
          <div className="entry-actions__meals">{MEALS.map((meal) => <button type="button" className="button button--secondary" key={meal.id}
            disabled={!actionEntries.length || actionEntries.every((entry) => entry.mealSlot === meal.id)}
            onClick={() => moveTo(meal.id)}>{meal.label}</button>)}</div>
          {actionEntry ? <>
            <button type="button" className="button button--secondary" onClick={() => { setActionTarget(undefined); onEdit(actionEntry); }}>Edit portion or note</button>
            {labelAllowed(actionEntry.snapshot.name, actionEntry.snapshot.brand) ? (
              <button type="button" className="button button--secondary" onClick={() => {
                const copied = store.copyEntry(actionEntry.id, dateKey, actionEntry.mealSlot);
                setActionTarget(undefined);
                if (copied) onToast(`${actionEntry.snapshot.name} logged again.`, () => store.deleteEntry(copied.id));
              }}><RefreshCw /> Log again</button>
            ) : null}
            <button type="button" className="button button--danger" onClick={() => removeEntry(actionEntry)}><Trash2 /> Delete food</button>
          </> : null}
        </div>
      </BottomSheet>
    </div>
  );
}

function HistoryView({ state, onSelectDate }: { state: FareState; onSelectDate: (date: string) => void }) {
  const today = toDateKey(new Date());
  const firstDay = state.entries.filter((entry) => !entry.deleted).map((entry) => entry.dateKey).sort()[0];
  const days = visibleHistoryDateKeys(state.entries, today)
    .filter((dateKey) => firstDay !== undefined && dateKey >= firstDay)
    .map((dateKey) => summarizeDay(state.entries, dateKey));
  return (
    <div className="page page-stack">
      <label className="history-jump">
        <span>Open a day</span>
        <input
          type="date"
          max={today}
          aria-label="Open a day in the diary"
          onChange={(event) => {
            if (event.target.value) onSelectDate(event.target.value);
          }}
        />
      </label>
      {!days.length ? <EmptyState title="Nothing logged yet" description="Days you log show up here." /> : null}
      <div className="history-list">
        {days.map((day) => (
          <button type="button" className={`history-day${day.entryCount ? '' : ' history-day--empty'}`} key={day.dateKey} onClick={() => onSelectDate(day.dateKey)}>
            <span className="history-day__date">{formatDate(day.dateKey, { weekday: 'short', month: 'short', day: 'numeric' })}<span>{day.entryCount ? `${day.entryCount} logged` : 'Not logged'}</span></span>
            <span className="history-day__macros">
              <span className="history-day__macro">Protein<strong>{formatNumber(day.totals.proteinG)} g</strong></span>
              <span className="history-day__macro">Carbs<strong>{formatNumber(day.totals.carbsG)} g</strong></span>
              <span className="history-day__macro">Fat<strong>{formatNumber(day.totals.fatG)} g</strong></span>
            </span>
            <strong className="history-day__calories">{day.entryCount ? formatNumber(day.totals.calories) : '–'}<small>{day.entryCount ? ' kcal' : ''}</small></strong>
          </button>
        ))}
      </div>
    </div>
  );
}

function InsightsView({ state, onSelectDate }: { state: FareState; onSelectDate: (date: string) => void }) {
  const [range, setRange] = useState<'7' | '30'>('7');
  const count = Number(range);
  const today = toDateKey(new Date());
  const days = dateRange(addDays(today, -(count - 1)), today).map((dateKey) => summarizeDay(state.entries, dateKey));
  const logged = days.filter((day) => day.entryCount > 0);
  const totals = addNutrition(...logged.map((day) => day.totals));
  const average = scaleNutrition(totals, logged.length ? 1 / logged.length : 0);
  const maxCalories = Math.max(state.targets.calories, ...days.map((day) => day.totals.calories), 1);
  const frequency = new Map<string, { id: string; name: string; count: number; calories: number }>();
  state.entries.filter((entry) => !entry.deleted && days.some((day) => day.dateKey === entry.dateKey)).forEach((entry) => {
    const key = `${entry.snapshot.name}|${entry.snapshot.brand ?? ''}`.toLocaleLowerCase();
    const current = frequency.get(key) ?? { id: key, name: entry.snapshot.name, count: 0, calories: 0 };
    current.count += 1;
    current.calories += entry.snapshot.nutrition.calories;
    frequency.set(key, current);
  });
  const frequent = [...frequency.values()].sort((left, right) => right.count - left.count || right.calories - left.calories).slice(0, 6);
  const week = summarizeWeek(state.entries, today, state.settings.weekStartsOn);
  const byMeal = MEALS.map((meal) => ({ meal, total: addNutrition(...logged.map((day) => day.byMeal[meal.id])).calories })).sort((left, right) => right.total - left.total);

  if (!state.entries.some((entry) => !entry.deleted)) {
    return (
      <div className="page page-stack">
        <EmptyState title="Nothing to show yet" description="Log a few days of food to see your averages and the foods you eat most." />
      </div>
    );
  }

  return (
    <div className="page page-stack">
      <div className="insights-range"><p>Averages only count days you logged.</p>{<SegmentedControl value={range} onChange={setRange} label="Insight range" options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} size="small" />}</div>
      <div className="card-grid card-grid--four">
        <article className="stat-card stat-card--calories"><span className="stat-card__header">Average calories</span><strong className="stat-card__value">{formatNumber(average.calories)}</strong><span className="stat-card__detail">{logged.length} logged day{logged.length === 1 ? '' : 's'}</span></article>
        <article className="stat-card stat-card--protein"><span className="stat-card__header">Average protein</span><strong className="stat-card__value">{formatNumber(average.proteinG)} g</strong></article>
        <article className="stat-card stat-card--carbs"><span className="stat-card__header">Average carbs</span><strong className="stat-card__value">{formatNumber(average.carbsG)} g</strong></article>
        <article className="stat-card stat-card--fat"><span className="stat-card__header">Average fat</span><strong className="stat-card__value">{formatNumber(average.fatG)} g</strong></article>
        <article className="stat-card stat-card--fiber"><span className="stat-card__header">Average fiber</span><strong className="stat-card__value">{formatNumber(average.fiberG)} g</strong></article>
        <article className="stat-card stat-card--sodium"><span className="stat-card__header">Average sodium</span><strong className="stat-card__value">{formatNumber(average.sodiumMg)} mg</strong></article>
      </div>

      <Panel>
        <SectionHeading
          title="This week"
          size="small"
          description={`${formatDate(week.startDateKey, { month: 'short', day: 'numeric' })} to ${formatDate(week.endDateKey, { month: 'short', day: 'numeric' })}`}
        />
        <p className="chart-caption">
          {week.daysWithEntries
            ? `${formatNumber(week.dailyAverage.calories)} kcal a day on average, over ${week.daysWithEntries} logged day${week.daysWithEntries === 1 ? '' : 's'}.`
            : 'No foods logged this week yet.'}
        </p>
      </Panel>

      <Panel className="chart-card">
        <div className="chart-header"><div><h3 className="chart-title">Calories by day</h3><p className="chart-caption">Blank bars are unlogged days.</p></div><SourceBadge source="history" label={`${logged.length} of ${count} days logged`} /></div>
        <div className="bar-chart" role="list" aria-label={`Calorie totals across the last ${count} days`}>
          {days.map((day) => {
            const caloriesLabel = day.entryCount ? `${formatNumber(day.totals.calories)} calories` : 'Not logged';
            const over = state.targets.calories > 0 && day.entryCount > 0 && day.totals.calories > state.targets.calories;
            return (
              <div className="bar-chart__group" role="listitem" key={day.dateKey}>
                <button
                  type="button"
                  className="bar-chart__button"
                  aria-label={`${formatDate(day.dateKey, { weekday: 'long', month: 'long', day: 'numeric' })}, ${caloriesLabel}`}
                  onClick={() => onSelectDate(day.dateKey)}
                >
                  <span className={`bar-chart__bar${day.entryCount ? '' : ' is-empty'}${over ? ' is-over' : ''}`} style={{ height: day.entryCount ? `${Math.max(3, (day.totals.calories / maxCalories) * 100)}%` : '3%' }} />
                  <span className="bar-chart__label">{formatDate(day.dateKey, { month: 'numeric', day: 'numeric' })}</span>
                </button>
              </div>
            );
          })}
        </div>
      </Panel>

      <div className="card-grid card-grid--two">
        <Panel><SectionHeading title="Most logged" size="small" />{frequent.length ? <div className="list">{frequent.map((item, index) => <div className="list-row" key={item.id}><span className="list-row__icon">{index + 1}</span><span className="list-row__copy"><strong className="list-row__title">{item.name}</strong><span className="list-row__detail">{item.count} {item.count === 1 ? 'time' : 'times'}</span></span><span className="list-row__value">{formatNumber(item.calories)} kcal</span></div>)}</div> : <EmptyState compact title="Nothing logged in this period" description="" />}</Panel>
        <Panel><SectionHeading title="Calories by meal" size="small" /><div className="list">{byMeal.map(({ meal, total }) => <div className="list-row" key={meal.id}><span className="list-row__copy"><strong className="list-row__title">{meal.label}</strong><span className="list-row__detail">{totals.calories ? `${formatNumber((total / totals.calories) * 100)}%` : 'Nothing logged'}</span></span><span className="list-row__value">{formatNumber(total)} kcal</span></div>)}</div></Panel>
      </div>
    </div>
  );
}

function ProfileView({ state, store, sync, onToast }: { state: FareState; store: FareStore; sync: FareSync; onToast: (message: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const vegetarian = useVegetarianOnly();
  const [targets, setTargets] = useState({ ...state.targets });
  useEffect(() => setTargets({ ...state.targets }), [state.targets]);

  function saveTargets(event: React.FormEvent) {
    event.preventDefault();
    store.updateTargets({
      calories: Math.max(0, Number(targets.calories)),
      proteinG: Math.max(0, Number(targets.proteinG)),
      carbsG: Math.max(0, Number(targets.carbsG)),
      fatG: Math.max(0, Number(targets.fatG)),
      fiberG: Math.max(0, Number(targets.fiberG)),
      sodiumMg: Math.max(0, Number(targets.sodiumMg)),
    });
    onToast('Goals saved.');
  }

  async function importBackup(file: File) {
    try {
      const state = parseFareState(JSON.parse(await file.text()));
      if (!window.confirm(`Replace your diary with the one in “${file.name}”? Download a backup first if you want to keep what’s here.`)) return;
      store.replaceState(state);
      onToast('Backup restored.');
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'That file isn’t a Fare backup.');
    }
  }

  return (
    <div className="page page-stack">
      <div className="page-stack">
        <Panel>
          <SectionHeading title="Daily goals" size="small" description="These start at the FDA daily values used on food labels. Set them to whatever you’re aiming for." />
          <form className="form-grid" onSubmit={saveTargets}>
            {([
              ['calories', 'Calories', 'kcal'],
              ['proteinG', 'Protein', 'g'],
              ['carbsG', 'Carbs', 'g'],
              ['fatG', 'Fat', 'g'],
              ['fiberG', 'Fiber', 'g'],
              ['sodiumMg', 'Sodium', 'mg'],
            ] as const).map(([key, label, unit]) => <label className="field" key={key}><span className="field__label">{label}</span><span className="input-shell"><input className="input" type="number" min="0" step="1" value={targets[key]} onChange={(event) => setTargets((current) => ({ ...current, [key]: Number(event.target.value) }))} /><span className="input-affix">{unit}</span></span></label>)}
            <div className="form-grid__full"><button type="submit" className="button button--primary">Save goals</button></div>
          </form>
        </Panel>
      </div>

      <div className="card-grid card-grid--two">
        <Panel>
          <SectionHeading title="Display" size="small" />
          <div className="settings-list">
            <div className="settings-row"><span className="settings-row__copy"><strong>Theme</strong></span><SegmentedControl value={state.settings.theme} onChange={(theme) => store.updateSettings({ theme })} label="Theme" options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} size="small" /></div>
            <label className="settings-row"><span className="settings-row__copy"><strong>Vegetarian foods only</strong><span>Hides meat and fish. Eggs and dairy stay.</span></span><span className="switch"><input type="checkbox" checked={vegetarian} onChange={(event) => chooseFoods(event.target.checked ? 'vegetarian' : 'any')} /><span className="switch__track" /></span></label>
            <label className="settings-row"><span className="settings-row__copy"><strong>Show goals</strong><span>Turn this off to log food without a target.</span></span><span className="switch"><input type="checkbox" checked={state.settings.showMacroTargets} onChange={(event) => store.updateSettings({ showMacroTargets: event.target.checked })} /><span className="switch__track" /></span></label>
            <div className="settings-row"><span className="settings-row__copy"><strong>Week starts on</strong></span><SegmentedControl value={String(state.settings.weekStartsOn) as '0' | '1'} onChange={(value) => store.updateSettings({ weekStartsOn: Number(value) as 0 | 1 })} label="Week starts" options={[{ value: '1', label: 'Mon' }, { value: '0', label: 'Sun' }]} size="small" /></div>
          </div>
        </Panel>
        <Panel>
          <SectionHeading title="Backup" size="small" description={sync.user ? undefined : 'Your diary is saved in this browser only. Clearing its data deletes it, so download a backup now and then.'} />
          <div className="data-actions">
            <button type="button" className="button button--secondary" onClick={() => downloadFile(`fare-backup-${toDateKey(new Date())}.json`, 'application/json', JSON.stringify(state, null, 2))}><Download /> Download backup</button>
            <button type="button" className="button button--secondary" onClick={() => downloadFile(`fare-diary-${toDateKey(new Date())}.csv`, 'text/csv', exportDiaryCsv(state))}><Download /> Export to spreadsheet</button>
            <button type="button" className="button button--outline" onClick={() => fileRef.current?.click()}><Upload /> Restore backup</button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importBackup(file); }} />
            <button type="button" className="button button--danger" onClick={() => { if (window.confirm('Delete your whole diary, saved foods and goals? Download a backup first if you might want them later.')) store.resetState(); }}><Trash2 /> Delete everything</button>
          </div>
        </Panel>
      </div>

      <Panel>
        <SectionHeading title="Sync" size="small" />
        <p className="fine-print">
          {sync.user
            ? `Signed in as ${sync.user.email}.`
            : 'Sync between devices is only set up for the site owner.'}
          {sync.message ? ` ${sync.message}` : ''}
        </p>
        <div className="data-actions">
          {sync.user
            ? <button type="button" className="button button--secondary" disabled={sync.signingOut} onClick={() => void sync.signOut()}>{sync.signingOut ? <LoaderCircle className="spin" /> : <LogOut />} Sign out</button>
            : <button type="button" className="button button--secondary" onClick={() => void sync.signIn()}><LogIn /> Owner sign-in</button>}
        </div>
      </Panel>

      <p className="fine-print">
        Everyday foods come from <a href="https://fdc.nal.usda.gov/">USDA FoodData Central</a>. Packaged foods come from <a href="https://world.openfoodfacts.org/">Open Food Facts</a>, which anyone can edit, so check the label when it matters. Fare is a tracking tool, not medical advice.{' '}
        <a href={`${import.meta.env.BASE_URL}documentation/`}>Help</a>
      </p>
    </div>
  );
}

function EntryEditor({ entry, store, onClose }: { entry: FoodEntry | null; store: FareStore; onClose: () => void }) {
  const [servings, setServings] = useState(1);
  const [mealSlot, setMealSlot] = useState<MealSlot>('other');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!entry) return;
    setServings(entry.snapshot.servings);
    setMealSlot(entry.mealSlot);
    setNote(entry.note ?? '');
  }, [entry]);
  return <Modal open={Boolean(entry)} onClose={onClose} title="Edit food" description={entry?.snapshot.name} width="small" footer={<><button type="button" className="button button--secondary" onClick={onClose}>Cancel</button><button type="button" className="button button--primary" onClick={() => {
    if (!entry) return;
    const safeServings = Math.max(0.01, servings);
    store.updateEntry(entry.id, {
      mealSlot,
      note: note.trim() || undefined,
      snapshot: createNutritionSnapshot({ ...entry.snapshot, servings: safeServings, nutrition: scaleNutrition(entry.snapshot.nutritionPerServing, safeServings) }),
    });
    onClose();
  }}>Save changes</button></>}>
    {entry && <div className="form-grid"><div className="form-grid__full"><ServingAmount value={servings} onChange={setServings} serving={entry.snapshot.serving} nutrition={entry.snapshot.nutritionPerServing} /></div><label className="field"><span className="field__label">Meal</span><select className="select" value={mealSlot} onChange={(event) => setMealSlot(event.target.value as MealSlot)}>{MEALS.map((meal) => <option value={meal.id} key={meal.id}>{meal.label}</option>)}</select></label><label className="field form-grid__full"><span className="field__label">Note <span className="field__optional">optional</span></span><textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} /></label></div>}
  </Modal>;
}

const WELCOME_GOALS = [
  ['calories', 'Calories', 'kcal'],
  ['proteinG', 'Protein', 'g'],
  ['carbsG', 'Carbs', 'g'],
  ['fatG', 'Fat', 'g'],
] as const;

function Welcome({ state, store }: { state: FareState; store: FareStore }) {
  const [goals, setGoals] = useState<Record<string, string>>(() => Object.fromEntries(
    WELCOME_GOALS.map(([key]) => [key, String(state.targets[key])]),
  ));
  const [vegetarian, setVegetarian] = useState(false);

  function finish(withGoals: boolean) {
    chooseFoods(vegetarian ? 'vegetarian' : 'any');
    // Only save what was changed here, so signing in later can't replace synced goals with these.
    const changed = WELCOME_GOALS
      .map(([key]) => [key, Math.max(0, Number(goals[key]) || 0)] as const)
      .filter(([key, value]) => value !== state.targets[key]);
    if (withGoals && changed.length) store.updateTargets(Object.fromEntries(changed));
    if (!withGoals) store.updateSettings({ showMacroTargets: false });
    store.updateProfile({ onboardingComplete: true });
  }

  return (
    <Modal
      open={!state.profile.onboardingComplete}
      onClose={() => finish(true)}
      title="Set your daily goals"
      description="They start at the FDA daily values used on food labels. You can change them later in Settings."
      width="small"
      footer={(
        <>
          <button type="button" className="button button--secondary" onClick={() => finish(false)}>No goals</button>
          <button type="submit" form="welcome-goals" className="button button--primary">Start</button>
        </>
      )}
    >
      <form id="welcome-goals" className="form-grid" onSubmit={(event) => { event.preventDefault(); finish(true); }}>
        {WELCOME_GOALS.map(([key, label, unit]) => (
          <label className="field" key={key}>
            <span className="field__label">{label}</span>
            <span className="input-shell">
              <input className="input" type="number" inputMode="numeric" min="0" step="1" value={goals[key]} onChange={(event) => setGoals((current) => ({ ...current, [key]: event.target.value }))} />
              <span className="input-affix">{unit}</span>
            </span>
          </label>
        ))}
        <label className="settings-row form-grid__full">
          <span className="settings-row__copy"><strong>Vegetarian foods only</strong><span>Hides meat and fish. Eggs and dairy stay.</span></span>
          <span className="switch"><input type="checkbox" checked={vegetarian} onChange={(event) => setVegetarian(event.target.checked)} /><span className="switch__track" /></span>
        </label>
      </form>
    </Modal>
  );
}

export default function App() {
  const store = useFareStore();
  const sync = useFareSync(store);
  const [route, setCurrentRoute] = useState<Route>(currentRoute);
  const [dateKey, setDateKey] = useState(() => toDateKey(new Date()));
  const [addOpen, setAddOpen] = useState(false);
  const [defaultMeal, setDefaultMeal] = useState<MealSlot>('snack');
  const [editingEntry, setEditingEntry] = useState<FoodEntry | null>(null);
  const [toast, setToast] = useState<{ message: string; undo?: () => void }>();
  const notify: Notify = (message, undo) => setToast({ message, undo });
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(() => window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

  useEffect(() => {
    const onHash = () => setCurrentRoute(currentRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystemTheme(media.matches ? 'light' : 'dark');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const state = store.state;
  const resolvedTheme = state?.settings.theme === 'system' || !state ? systemTheme : state.settings.theme;
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', resolvedTheme === 'light' ? '#f7f7f6' : '#171410');
  }, [resolvedTheme]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const routeMeta = NAVIGATION.find((item) => item.id === route) ?? NAVIGATION[0];
  const openAdd = (slot: MealSlot = 'snack') => { setDefaultMeal(slot); setAddOpen(true); };

  if (!state) return <div className="loading-screen"><BrandMark size={62} /><LoaderCircle className="spin" /><span>Loading…</span></div>;

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <a href="#today" className="app-brand"><BrandMark size={46} decorative /><span><strong>Fare</strong></span></a>
        <nav className="app-nav" aria-label="Pages">{NAVIGATION.map(({ id, label, icon: Icon }) => <a href={`#${id}`} key={id} className={`app-nav__item${route === id ? ' is-active' : ''}`} aria-current={route === id ? 'page' : undefined}><Icon /><span>{label}</span></a>)}</nav>
        <div className="app-sidebar__footer"><SyncPill sync={sync} onClick={() => setRoute('profile')} /><a className="sidebar-docs-link" href={`${import.meta.env.BASE_URL}documentation/`}>Help</a></div>
      </aside>
      <main className="app-main">
        {store.storageError && <div className="notice notice--warning" role="alert"><div><strong>Your changes aren’t being saved.</strong><p>This browser is out of space or blocking storage. Keep this tab open and download a backup, then try again.</p><div className="data-actions"><button type="button" className="button button--secondary" onClick={store.retryPersistence} disabled={store.storageStatus === 'saving'}>{store.storageStatus === 'saving' ? 'Retrying…' : 'Try again'}</button><button type="button" className="button button--outline" onClick={() => downloadFile(`fare-backup-${toDateKey(new Date())}.json`, 'application/json', JSON.stringify(state, null, 2))}><Download /> Download backup</button></div></div></div>}
        <header className="app-header"><div><h1 className="app-header__title">{routeMeta.label}</h1></div><div className="app-header__actions"><SyncPill sync={sync} onClick={() => setRoute('profile')} /><button type="button" className="button button--primary" onClick={() => openAdd()}><Plus /> Log food</button></div></header>
        {route === 'today' && <TodayView state={state} store={store} dateKey={dateKey} onDateChange={setDateKey} onAdd={openAdd} onEdit={setEditingEntry} onToast={notify} />}
        {route === 'history' && <HistoryView state={state} onSelectDate={(date) => { setDateKey(date); setRoute('today'); }} />}
        {route === 'insights' && <InsightsView state={state} onSelectDate={(date) => { setDateKey(date); setRoute('today'); }} />}
        {route === 'profile' && <ProfileView state={state} store={store} sync={sync} onToast={notify} />}
      </main>
      <nav className="bottom-nav" aria-label="Pages">{NAVIGATION.map(({ id, label, icon: Icon }) => <a href={`#${id}`} key={id} className={`bottom-nav__item${route === id ? ' is-active' : ''}`} aria-current={route === id ? 'page' : undefined}><Icon /><span>{label}</span></a>)}</nav>
      <button type="button" className="floating-add" onClick={() => openAdd()} aria-label="Log food"><Plus /></button>
      <AddFoodSheet open={addOpen} onClose={() => setAddOpen(false)} state={state} store={store} dateKey={dateKey} defaultMealSlot={defaultMeal} onToast={notify} />
      <EntryEditor entry={editingEntry} store={store} onClose={() => setEditingEntry(null)} />
      <Welcome state={state} store={store} />
      {sync.signingOut && <div className="blocking-scrim"><LoaderCircle className="spin" /><strong>Saving your last changes…</strong></div>}
      {toast && <div className="toast-region"><Toast message={toast.message} actionLabel={toast.undo ? "Undo" : undefined} onAction={() => { toast.undo?.(); setToast(undefined); }} onDismiss={() => setToast(undefined)} /></div>}
    </div>
  );
}
