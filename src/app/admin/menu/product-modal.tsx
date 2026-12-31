"use client";

import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { Plus, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  createProduct,
  updateProduct,
  getProductRecipe,
  setProductRecipe,
  uploadProductImage,
} from "@/lib/services/menu";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { parseRecipe, type RecipeLine } from "@/lib/recipe";
import type { Category, Ingredient, Product } from "@/lib/types/domain";

export function ProductModal({
  open,
  onClose,
  onSaved,
  product,
  categories,
  ingredients,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  product: Product | null;
  categories: Category[];
  ingredients: Ingredient[];
}) {
  // Callers mount this with a key tied to the product, so form state is seeded
  // from props on mount instead of being re-synced through an effect.
  const [name, setName] = useState(product?.name ?? "");
  const [categoryId, setCategoryId] = useState(product?.category_id ?? categories[0]?.id ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(product ? String(product.price) : "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [available, setAvailable] = useState(product?.available ?? true);
  const imageUrl = product?.image_url ?? null;
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [recipe, setRecipe] = useState<RecipeLine[]>([]);
  // An unloaded recipe looks the same as an empty one, so it is tracked
  // separately: saving must never overwrite a recipe we haven't seen.
  const [recipeState, setRecipeState] = useState<"loading" | "ready" | "failed">(
    product ? "loading" : "ready"
  );
  const [recipeAttempt, setRecipeAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  // Set once a new product is stored, so retrying after a failed recipe write
  // updates that product instead of creating a second one.
  const createdId = useRef<string | null>(null);
  const t = useT();

  // The existing recipe still has to be fetched — that's a genuine external
  // read, not prop syncing.
  useEffect(() => {
    if (!product) return;
    let cancelled = false;
    const supabase = createClient();
    getProductRecipe(supabase, product.id)
      .then((rows) => {
        if (cancelled) return;
        setRecipe(rows.map((r) => ({ ingredientId: r.ingredient_id, quantity: String(r.quantity) })));
        setRecipeState("ready");
      })
      .catch(() => {
        if (!cancelled) setRecipeState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [product, recipeAttempt]);

  function retryRecipe() {
    setRecipeState("loading");
    setRecipeAttempt((n) => n + 1);
  }

  function addRecipeLine() {
    setRecipe((prev) => {
      const used = new Set(prev.map((r) => r.ingredientId));
      const next = ingredients.find((i) => !used.has(i.id)) ?? ingredients[0];
      return [...prev, { ingredientId: next?.id ?? "", quantity: "" }];
    });
  }

  function updateRecipeLine(idx: number, patch: Partial<RecipeLine>) {
    setRecipe((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function removeRecipeLine(idx: number) {
    setRecipe((prev) => prev.filter((_, i) => i !== idx));
  }

  async function submit() {
    if (!name.trim() || !price) {
      toast.error(t("validation.nameAndPriceRequired"));
      return;
    }
    const parsedRecipe = parseRecipe(recipe);
    if (!parsedRecipe.ok) {
      const ingredient = ingredients.find((i) => i.id === parsedRecipe.ingredientId)?.name ?? "";
      toast.error(
        parsedRecipe.problem === "duplicateIngredient"
          ? t("menu.recipeDuplicate", { name: ingredient })
          : t("menu.recipeQuantity", { name: ingredient })
      );
      return;
    }
    setSaving(true);
    try {
      const supabase = createClient();
      let finalImageUrl = imageUrl;
      if (imageFile) {
        finalImageUrl = await uploadProductImage(supabase, imageFile);
      }

      const payload = {
        name: name.trim(),
        category_id: categoryId || null,
        description: description.trim() || null,
        price: Number(price),
        sku: sku.trim() || null,
        available,
        image_url: finalImageUrl,
      };

      const existingId = product?.id ?? createdId.current;
      const saved = existingId
        ? await updateProduct(supabase, existingId, payload)
        : await createProduct(supabase, payload);
      if (!product) createdId.current = saved.id;

      if (recipeState === "ready") {
        await setProductRecipe(supabase, saved.id, parsedRecipe.items);
      }

      toast.success(product ? t("menu.productUpdated") : t("menu.productCreated"));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("menu.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={product ? t("menu.editProduct") : t("menu.newProduct")} size="lg">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <div>
            <Label htmlFor="p-name">{t("common.name")}</Label>
            <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="p-category">{t("common.category")}</Label>
            <Select id="p-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="p-desc">{t("common.description")}</Label>
            <Textarea id="p-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="p-price">{t("common.price")}</Label>
              <Input
                id="p-price"
                type="number"
                step="0.01"
                min={0}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="p-sku">{t("menu.sku")}</Label>
              <Input id="p-sku" value={sku} onChange={(e) => setSku(e.target.value)} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm touch:min-h-11">
            <input
              type="checkbox"
              checked={available}
              onChange={(e) => setAvailable(e.target.checked)}
              className="h-4 w-4 shrink-0 rounded border-border touch:h-5 touch:w-5"
            />
            {t("menu.availableForOrdering")}
          </label>
          <div>
            <Label>{t("common.image")}</Label>
            <div className="flex items-center gap-3">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg bg-muted text-2xl">
                {imageFile ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={URL.createObjectURL(imageFile)} alt="" className="h-full w-full object-cover" />
                ) : imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imageUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  "🍽️"
                )}
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted">
                <Upload className="h-4 w-4" />
                {t("common.upload")}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="mb-0">{t("menu.recipeIngredients")}</Label>
            <Button variant="outline" size="sm" onClick={addRecipeLine} disabled={recipeState !== "ready"}>
              <Plus className="h-3.5 w-3.5" /> {t("common.add")}
            </Button>
          </div>
          <div className="space-y-2">
            {recipeState === "loading" && (
              <p className="text-xs text-muted-foreground">{t("common.loading")}</p>
            )}
            {recipeState === "failed" && (
              <div role="alert" className="flex items-center justify-between gap-2 rounded-lg bg-warning-bg p-2 text-xs text-warning">
                <span>{t("menu.recipeLoadFailed")}</span>
                <Button variant="outline" size="sm" onClick={retryRecipe}>
                  {t("common.retry")}
                </Button>
              </div>
            )}
            {recipeState === "ready" && recipe.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {t("menu.noRecipe")}
              </p>
            )}
            {recipe.map((line, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <Select
                  value={line.ingredientId}
                  onChange={(e) => updateRecipeLine(idx, { ingredientId: e.target.value })}
                  className="flex-1"
                >
                  {ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>
                      {ing.name} ({ing.unit})
                    </option>
                  ))}
                </Select>
                <Input
                  type="number"
                  step="0.001"
                  min={0}
                  placeholder={t("common.qty")}
                  className="w-24"
                  value={line.quantity}
                  onChange={(e) => updateRecipeLine(idx, { quantity: e.target.value })}
                />
                <button
                  onClick={() => removeRecipeLine(idx)}
                  className="text-muted-foreground hover:text-danger"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5 flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button loading={saving} disabled={recipeState === "loading"} onClick={submit}>
          {t("menu.saveProduct")}
        </Button>
      </div>
    </Modal>
  );
}
