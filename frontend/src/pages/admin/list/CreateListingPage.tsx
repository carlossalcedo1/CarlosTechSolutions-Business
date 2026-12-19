import { useState, type FormEvent } from "react";
import { AdminPageHeader } from "../../../components/AdminLayout";
import { DeployPanel } from "../../../components/admin/DeployPanel";
import { BackToList, ErrorNote, PillButton, PillLink } from "../../../components/admin/ui";
import { ProductCard } from "../../../components/ProductCard";
import { PhotoPicker, imageReady, usePhotoPicker } from "../../../components/admin/PhotoPicker";
import {
  EMPTY_LISTING,
  ListingFields,
  appendListing,
  type ListingValues,
} from "../../../components/admin/ListingFields";
import { createListing, ApiError, type AdminItem } from "../../../lib/api";

// scripts/add_item.py as a form. Same fields in the same order, the same
// derived title (Brand Model Storage — never typed), and the same server-
// side validation and photo conversion, because the API runs the CLI's own
// code. Built for a phone first: one column, 16px inputs, native selects,
// and photos straight from the camera roll. The boxes themselves live in
// ListingFields, shared with Edit.

export function CreateListingPage() {
  const [values, setValues] = useState<ListingValues>(EMPTY_LISTING);
  const picker = usePhotoPicker();

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<AdminItem | null>(null);

  /** Back to a blank form, keeping category, brand and condition — the
   *  next device in a batch is usually the same kind as the last. */
  function startAnother() {
    picker.clear();
    setValues((v) => ({
      ...EMPTY_LISTING,
      category: v.category,
      brand: v.brand,
      condition: v.condition,
    }));
    setError(null);
    setCreated(null);
    window.scrollTo({ top: 0 });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSaving(true);

    const form = new FormData();
    appendListing(values, form);
    picker.appendTo(form);

    try {
      const item = await createListing(form);
      if (item.images[0]) await imageReady(item.images[0]);
      setCreated(item);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the listing.");
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    return (
      <div className="mx-auto max-w-xl">
        <BackToList />
        <AdminPageHeader
          title="Listed"
          description="Saved to the catalog. It reaches the shop when you deploy."
        />
        <div className="mt-6 max-w-xs">
          <ProductCard item={created} />
        </div>
        <div className="mt-8">
          <DeployPanel compact />
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <PillButton tone="outline" onClick={startAnother}>
            Create another
          </PillButton>
          <PillLink to="/admin/list" tone="outline">
            Back to List
          </PillLink>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl">
      <BackToList />
      <AdminPageHeader
        title="Create Listing"
        description="Same as add_item.py. The title is built for you from brand, model and storage."
      />

      <form onSubmit={submit} className="mt-6 space-y-5">
        <ListingFields values={values} onChange={setValues} />

        <PhotoPicker picker={picker} coverHint="The first photo is the one on shop cards." />

        <ErrorNote error={error} />

        <PillButton type="submit" disabled={saving} className="w-full sm:w-auto">
          {saving ? "Saving…" : "Create Listing"}
        </PillButton>
      </form>
    </div>
  );
}
