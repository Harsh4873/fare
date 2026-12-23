import { Minus, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import type { Nutrition, Serving } from '../model';
import { scaleNutrition } from '../nutrition';
import { cx } from '../ui';

const MIN_DEFAULT = 0.25;
const MAX_DEFAULT = 6;
const STEP_DEFAULT = 0.05;

const FRACTIONS: ReadonlyArray<readonly [number, string]> = [
  [0, ''],
  [0.25, '¼'],
  [0.5, '½'],
  [0.75, '¾'],
];

export function clampServing(value: number, min = MIN_DEFAULT, max = MAX_DEFAULT): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function snapServing(value: number, step = STEP_DEFAULT, min = MIN_DEFAULT, max = MAX_DEFAULT): number {
  const clamped = clampServing(value, min, max);
  const snapped = Math.round(clamped / step) * step;
  return Math.round(clampServing(snapped, min, max) * 100) / 100;
}

export function formatServingCount(value: number): string {
  const snapped = Math.round(value * 20) / 20;
  const whole = Math.floor(snapped + 1e-9);
  const fraction = Math.round((snapped - whole) * 100) / 100;
  const glyph = FRACTIONS.find(([amount]) => Math.abs(amount - fraction) < 0.03)?.[1];
  if (fraction < 0.03) return String(whole);
  if (glyph) return whole === 0 ? glyph : `${whole}${glyph}`;
  return snapped.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function servingNoun(count: number): string {
  return Math.abs(count - 1) < 0.04 ? 'serving' : 'servings';
}

export interface ServingAmountProps {
  value: number;
  onChange: (value: number) => void;
  serving: Serving;
  nutrition?: Nutrition;
  min?: number;
  max?: number;
  step?: number;
}

function tidy(value: number, digits = 2): string {
  return String(Number(value.toFixed(digits)));
}

/** A serving count, the weight if the food has one, and a slider. All three stay in step. */
export function ServingAmount({
  value,
  onChange,
  serving,
  nutrition,
  min = MIN_DEFAULT,
  max = MAX_DEFAULT,
  step = STEP_DEFAULT,
}: ServingAmountProps) {
  const labelId = useId();
  const [draft, setDraft] = useState<{ field: 'count' | 'weight'; text: string } | null>(null);
  const amount = Number.isFinite(value) && value > 0 ? value : min;
  const sliderMax = Math.max(max, amount);
  const scaled = nutrition ? scaleNutrition(nutrition, amount) : undefined;
  const weighed = (serving.unit === 'g' || serving.unit === 'ml') && serving.quantity > 1;
  // "85 g" as a serving already says the weight.
  const labelIsWeight = /^\d+(?:\.\d+)?\s*(?:g|ml)$/i.test(serving.label.trim());

  function type(field: 'count' | 'weight', text: string) {
    if (!/^\d*\.?\d*$/.test(text)) return;
    setDraft({ field, text });
    const typed = Number(text);
    if (!(typed > 0)) return;
    onChange(field === 'count' ? typed : typed / serving.quantity);
  }

  function nudge(direction: 1 | -1) {
    setDraft(null);
    const next = direction > 0 ? Math.floor(amount * 2 + 1.001) / 2 : Math.ceil(amount * 2 - 1.001) / 2;
    onChange(Math.max(min, next));
  }

  return (
    <div className="serving-amount">
      <div className="serving-amount__inputs">
        <div className="field">
          <span className="field__label" id={`${labelId}-count`}>Servings</span>
          <span className="serving-amount__count">
            <button type="button" className="icon-button" aria-label="Less" onClick={() => nudge(-1)} disabled={amount <= min}><Minus /></button>
            <input
              className="input"
              inputMode="decimal"
              aria-labelledby={`${labelId}-count`}
              value={draft?.field === 'count' ? draft.text : tidy(amount)}
              onChange={(event) => type('count', event.target.value)}
              onBlur={() => setDraft(null)}
            />
            <button type="button" className="icon-button" aria-label="More" onClick={() => nudge(1)}><Plus /></button>
          </span>
        </div>
        {weighed ? (
          <label className="field">
            <span className="field__label">Weight</span>
            <span className="input-shell">
              <input
                className="input"
                inputMode="decimal"
                value={draft?.field === 'weight' ? draft.text : tidy(amount * serving.quantity, 0)}
                onChange={(event) => type('weight', event.target.value)}
                onBlur={() => setDraft(null)}
              />
              <span className="input-affix">{serving.unit}</span>
            </span>
          </label>
        ) : null}
      </div>
      <label className="serving-amount__spectrum">
        <span className="serving-amount__serving" id={labelId}>One serving is {serving.label}{weighed && !labelIsWeight ? `, ${tidy(serving.quantity, 0)} ${serving.unit}` : ''}</span>
        <input
          className="serving-amount__range"
          type="range"
          min={min}
          max={sliderMax}
          step={step}
          value={Math.max(min, amount)}
          aria-labelledby={labelId}
          aria-valuetext={`${formatServingCount(amount)} ${servingNoun(amount)}`}
          onChange={(event) => { setDraft(null); onChange(snapServing(Number(event.target.value), step, min, sliderMax)); }}
        />
      </label>
      {scaled ? (
        <div className={cx('food-result__nutrition', 'serving-amount__macros')}>
          <span><strong>{Math.round(scaled.calories)}</strong> kcal</span>
          <span><strong>{scaled.proteinG.toLocaleString(undefined, { maximumFractionDigits: 1 })}g</strong> protein</span>
          <span><strong>{scaled.carbsG.toLocaleString(undefined, { maximumFractionDigits: 1 })}g</strong> carbs</span>
          <span><strong>{scaled.fatG.toLocaleString(undefined, { maximumFractionDigits: 1 })}g</strong> fat</span>
        </div>
      ) : null}
    </div>
  );
}
