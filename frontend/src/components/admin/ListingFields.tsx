import { Field, inputClass } from "./ui";
import { CATEGORIES, CONDITIONS } from "../../lib/constants";
import type { AdminItem } from "../../lib/api";
import type { Category, Condition } from "../../types";

// The listing form's boxes, shared by Create and Edit so the two can't
// drift apart: Edit is the same form, filled in with what's listed.

export type ListingValues = {
  category: Category;
  brand: string;
  model: string;
  storage: string;
  condition: Condition;
  inventoryId: string;
  price: string;
  quantity: string;
  specLine: string;
  specs: string;
  featured: boolean;
};

export const EMPTY_LISTING: ListingValues = {
  category: "Phones",
  brand: "Apple",
  model: "",
  storage: "",
  condition: "A+ - Excellent",
  inventoryId: "",
  price: "",
  quantity: "1",
  specLine: "",
  specs: "",
  featured: false,
};

/** A listing as the form shows it: price in dollars, bullets one per line. */
export function listingValues(item: AdminItem): ListingValues {
  return {
    category: item.category,
    brand: item.brand,
    model: item.model,
    storage: item.storage,
    condition: item.condition,
    inventoryId: item.inventoryId,
    price: (item.priceCents / 100).toFixed(2).replace(/\.00$/, ""),
    quantity: String(item.quantity),
    specLine: item.specLine,
    specs: item.specs.join("\n"),
    featured: item.featured,
  };
}

/** Fields named exactly as the API's form expects. */
export function appendListing(values: ListingValues, form: FormData) {
  for (const [key, value] of Object.entries(values)) {
    form.set(key, typeof value === "boolean" ? (value ? "true" : "false") : value);
  }
}

/** Same rule as build_name() in backend/app/inventory.py: Brand Model,
 *  with storage only for computers — everywhere else it goes in the spec
 *  line instead. */
export function listingTitle(v: ListingValues) {
  const parts = v.category === "Computers" ? [v.brand, v.model, v.storage] : [v.brand, v.model];
  return parts.map((s) => s.trim()).filter(Boolean).join(" ");
}

export function ListingFields({
  values,
  onChange,
}: {
  values: ListingValues;
  onChange: (next: ListingValues) => void;
}) {
  const set =
    <K extends keyof ListingValues>(key: K) =>
    (value: ListingValues[K]) =>
      onChange({ ...values, [key]: value });
  const title = listingTitle(values);

  return (
    <>
      <Field label="Category" htmlFor="category">
        <select
          id="category"
          value={values.category}
          onChange={(e) => set("category")(e.target.value as Category)}
          className={inputClass}
        >
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Field label="Brand" htmlFor="brand">
          <input
            id="brand"
            required
            value={values.brand}
            onChange={(e) => set("brand")(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="Model" htmlFor="model">
          <input
            id="model"
            required
            value={values.model}
            onChange={(e) => set("model")(e.target.value)}
            placeholder="iPhone 13 (Mint)"
            className={inputClass}
          />
        </Field>
        <Field label="Storage" htmlFor="storage">
          <input
            id="storage"
            required
            value={values.storage}
            onChange={(e) => set("storage")(e.target.value)}
            placeholder="128GB"
            className={inputClass}
          />
        </Field>
      </div>

      <p className="-mt-2 text-sm text-muted">
        Title: <span className="font-medium text-ink">{title || "—"}</span>
      </p>

      <Field label="Condition" htmlFor="condition">
        <select
          id="condition"
          value={values.condition}
          onChange={(e) => set("condition")(e.target.value as Condition)}
          className={inputClass}
        >
          {CONDITIONS.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>

      <Field label="Inventory ID" htmlFor="inventoryId" hint="Cross-references your Notion database.">
        <input
          id="inventoryId"
          required
          value={values.inventoryId}
          onChange={(e) => set("inventoryId")(e.target.value)}
          placeholder="CTS-0142"
          autoCapitalize="characters"
          className={inputClass}
        />
      </Field>

      <div className="grid grid-cols-2 gap-5">
        <Field label="Price" htmlFor="price">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-base text-muted">
              $
            </span>
            <input
              id="price"
              required
              // decimal, not numeric: numeric gives an iPhone a keypad
              // with no decimal point, so $289.99 becomes impossible.
              inputMode="decimal"
              value={values.price}
              onChange={(e) => set("price")(e.target.value)}
              placeholder="289.99"
              className={`${inputClass} pl-7`}
            />
          </div>
        </Field>
        <Field label="Quantity" htmlFor="quantity">
          <input
            id="quantity"
            required
            inputMode="numeric"
            value={values.quantity}
            onChange={(e) => set("quantity")(e.target.value)}
            className={inputClass}
          />
        </Field>
      </div>

      <Field
        label="Short spec line"
        htmlFor="specLine"
        hint={
          values.category === "Computers"
            ? "The grey line under the name on shop cards."
            : "The grey line under the name on shop cards. Storage goes here, not in the title."
        }
      >
        <input
          id="specLine"
          required
          value={values.specLine}
          onChange={(e) => set("specLine")(e.target.value)}
          placeholder="Storage - Unlocked - Health"
          className={inputClass}
        />
      </Field>

      <Field label="Spec bullets" htmlFor="specs" hint="One per line. These are the bullets on the product page.">
        <textarea
          id="specs"
          required
          rows={4}
          value={values.specs}
          onChange={(e) => set("specs")(e.target.value)}
          placeholder={"Battery health 91%\nFactory unlocked\nNo scratches on screen"}
          className={inputClass}
        />
      </Field>

      <label className="flex cursor-pointer items-center gap-3 text-[15px] text-ink">
        <input
          type="checkbox"
          checked={values.featured}
          onChange={(e) => set("featured")(e.target.checked)}
          className="h-5 w-5 accent-brand"
        />
        Feature on the homepage
      </label>
    </>
  );
}
