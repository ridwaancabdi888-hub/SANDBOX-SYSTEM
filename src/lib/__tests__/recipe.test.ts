import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

import { parseRecipe } from "../recipe";
import { setProductRecipe } from "../services/menu";
import type { Database } from "../types/database.types";

describe("recipe validation", () => {
  test("converts typed lines to rows, rounded to the column's three decimals", () => {
    assert.deepEqual(
      parseRecipe([
        { ingredientId: "rice", quantity: "0.2" },
        { ingredientId: "oil", quantity: "0.0304" },
      ]),
      {
        ok: true,
        items: [
          { ingredient_id: "rice", quantity: 0.2 },
          { ingredient_id: "oil", quantity: 0.03 },
        ],
      }
    );
  });

  test("an empty recipe is valid", () => {
    assert.deepEqual(parseRecipe([]), { ok: true, items: [] });
  });

  test("reports a line whose quantity cannot be stored instead of dropping it", () => {
    for (const quantity of ["", "  ", "0", "-1", "abc", "0.0004", "Infinity"]) {
      assert.deepEqual(
        parseRecipe([{ ingredientId: "rice", quantity }]),
        { ok: false, problem: "invalidQuantity", ingredientId: "rice" },
        `quantity ${JSON.stringify(quantity)}`
      );
    }
  });

  test("reports an ingredient listed twice", () => {
    assert.deepEqual(
      parseRecipe([
        { ingredientId: "rice", quantity: "1" },
        { ingredientId: "rice", quantity: "2" },
      ]),
      { ok: false, problem: "duplicateIngredient", ingredientId: "rice" }
    );
  });
});

describe("saving a recipe", () => {
  /** The real client over a fake network, recording what would reach PostgREST. */
  function recorder(failMethod?: string) {
    const requests: { method: string; params: URLSearchParams; body: unknown }[] = [];
    const client = createClient<Database>("https://example.supabase.co", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const method = init?.method ?? "GET";
          requests.push({
            method,
            params: new URL(String(input)).searchParams,
            body: init?.body ? JSON.parse(String(init.body)) : null,
          });
          return method === failMethod
            ? new Response(JSON.stringify({ message: "rejected" }), { status: 400 })
            : new Response(null, { status: 204 });
        },
      },
    });
    return { client, requests };
  }

  const items = [
    { ingredient_id: "rice", quantity: 0.2 },
    { ingredient_id: "oil", quantity: 0.03 },
  ];

  test("writes the new lines first, then removes only the ones left out", async () => {
    const { client, requests } = recorder();
    await setProductRecipe(client, "meal", items);

    assert.deepEqual(requests.map((r) => r.method), ["POST", "DELETE"]);
    assert.equal(requests[0].params.get("on_conflict"), "product_id,ingredient_id");
    assert.deepEqual(
      requests[0].body,
      items.map((i) => ({ product_id: "meal", ...i }))
    );
    assert.equal(requests[1].params.get("product_id"), "eq.meal");
    assert.equal(requests[1].params.get("ingredient_id"), "not.in.(rice,oil)");
  });

  test("a rejected write leaves the stored recipe untouched", async () => {
    const { client, requests } = recorder("POST");
    await assert.rejects(setProductRecipe(client, "meal", items));
    assert.deepEqual(requests.map((r) => r.method), ["POST"]);
  });

  test("an empty recipe clears this product's lines only", async () => {
    const { client, requests } = recorder();
    await setProductRecipe(client, "meal", []);
    assert.deepEqual(requests.map((r) => r.method), ["DELETE"]);
    assert.equal(requests[0].params.get("product_id"), "eq.meal");
    assert.equal(requests[0].params.has("ingredient_id"), false);
  });
});
