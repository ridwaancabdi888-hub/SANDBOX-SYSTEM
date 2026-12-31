/**
 * Validation for the recipe lines typed into the product editor.
 *
 * A recipe decides how much stock each sale deducts, so a line that cannot be
 * saved has to be reported. Dropping it quietly would leave a product that
 * looks configured but never touches that ingredient's stock.
 */

export interface RecipeLine {
  ingredientId: string;
  quantity: string;
}

export interface RecipeItem {
  ingredient_id: string;
  quantity: number;
}

export type RecipeProblem = "invalidQuantity" | "duplicateIngredient";

export type RecipeResult =
  | { ok: true; items: RecipeItem[] }
  | { ok: false; problem: RecipeProblem; ingredientId: string };

/** `product_ingredients.quantity` is `numeric(12,3)` and must be above zero. */
function parseQuantity(value: string): number | null {
  if (!value.trim()) return null;
  const rounded = Math.round(Number(value) * 1000) / 1000;
  return Number.isFinite(rounded) && rounded > 0 ? rounded : null;
}

export function parseRecipe(lines: RecipeLine[]): RecipeResult {
  const items: RecipeItem[] = [];
  const seen = new Set<string>();
  for (const { ingredientId, quantity } of lines) {
    // No ingredient exists to pick yet, so there is nothing to save.
    if (!ingredientId) continue;
    // The table allows each ingredient once per product.
    if (seen.has(ingredientId)) return { ok: false, problem: "duplicateIngredient", ingredientId };
    const parsed = parseQuantity(quantity);
    if (parsed === null) return { ok: false, problem: "invalidQuantity", ingredientId };
    seen.add(ingredientId);
    items.push({ ingredient_id: ingredientId, quantity: parsed });
  }
  return { ok: true, items };
}
