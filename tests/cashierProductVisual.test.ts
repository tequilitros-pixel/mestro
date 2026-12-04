import { existsSync } from "node:fs";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getCashierProductVisual } from "../lib/pos/cashierProductVisual";

test("POSPress uses the verified Tequilitros photo files when no upload is configured", () => {
  for (const name of ["Vampiro", "Cantarito", "Paloma", "Tequimiche", "Tequimora", "Tequimojito", "Tequi Mango"]) {
    const visual = getCashierProductVisual("Tequilitros", name, "#ef4444");
    assert.equal(visual.type, "image", name);
    if (visual.type === "image") assert.ok(existsSync(`public${visual.url}`), name);
  }
});

test("POSPress keeps uploaded photos and never substitutes photos across categories", () => {
  const photo = "https://example.test/cantarito.webp";
  assert.deepEqual(getCashierProductVisual("Tequilitros", "Cantarito", photo), { type: "image", url: photo });
  assert.deepEqual(getCashierProductVisual("Otra categoría", "Cantarito", "#ef4444"), { type: "color", hex: "#ef4444" });
  assert.equal(getCashierProductVisual("Tequilitros", "Tequi Jamaica", null).type, "color");
});
