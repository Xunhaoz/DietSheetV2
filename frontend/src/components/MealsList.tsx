import type { MealOut } from '../api';
import {
  formatKcal,
  formatNumber,
  formatTimeInZone,
  mealStatusLabel,
  mealTypeLabel,
} from '../utils';

interface MealsListProps {
  meals: MealOut[];
  timezone: string;
  onSelectMeal: (meal: MealOut) => void;
  onAddMeal: () => void;
}

export default function MealsList({
  meals,
  timezone,
  onSelectMeal,
  onAddMeal,
}: MealsListProps) {
  return (
    <section className="card meals-card" aria-label="Meals">
      <div className="card-header">
        <div className="meals-header-left">
          <h2 className="card-title">Meals</h2>
          <span className="count-pill">{meals.length}</span>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={onAddMeal}>
          + Add meal
        </button>
      </div>

      {meals.length === 0 ? (
        <div className="meals-empty">No meals recorded</div>
      ) : (
        <div className="meals-list">
          {meals.map((meal) => (
            <button
              key={meal.id}
              type="button"
              className="meal-row"
              onClick={() => onSelectMeal(meal)}
            >
              <img
                src={meal.photoUrl}
                alt={mealTypeLabel(meal.mealType)}
                className="meal-thumb"
                loading="lazy"
              />

              <div className="meal-main">
                <div className="meal-meta-line">
                  <span className="meal-type">{mealTypeLabel(meal.mealType)}</span>
                  <span className="meal-time">{formatTimeInZone(meal.capturedAt, timezone)}</span>
                  <span className={`status-badge ${meal.status}`}>
                    <span className="status-dot" />
                    {mealStatusLabel(meal.status)}
                  </span>
                </div>

                {meal.foods && <p className="meal-foods">{meal.foods}</p>}
                {meal.notes && <p className="meal-notes">{meal.notes}</p>}
              </div>

              <div className="meal-nutrients-col">
                <div className="meal-kcal">
                  {formatKcal(meal.caloriesKcal)}
                  {meal.caloriesKcal !== null && <span className="meal-kcal-unit">kcal</span>}
                </div>
                <div className="meal-macros">
                  C {formatNumber(meal.carbsG, 1)} · P {formatNumber(meal.proteinG, 1)} · F{' '}
                  {formatNumber(meal.fatG, 1)} · Fib {formatNumber(meal.fiberG, 1)}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
