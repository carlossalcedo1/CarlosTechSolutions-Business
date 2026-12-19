import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { AdminPageHeader } from "../../../components/AdminLayout";
import { DeployPanel } from "../../../components/admin/DeployPanel";
import { BackToList, ErrorNote, PillButton, PillLink } from "../../../components/admin/ui";
import { ProductCard } from "../../../components/ProductCard";
import { PhotoPicker, imageReady, usePhotoPicker } from "../../../components/admin/PhotoPicker";
import {
  ListingFields,
  appendListing,
  listingValues,
  type ListingValues,
} from "../../../components/admin/ListingFields";
import { updateListing, ApiError, type AdminItem } from "../../../lib/api";
import { useAdminInventory } from "./useAdminInventory";

// The Create form again, filled in with the listing as it is — every box,
// and the photos, which can be added, removed or reordered here. Saving
// sends the whole listing; the link (its id) never changes.

export function EditListingPage() {
  const { id = "" } = useParams();
  const { data, error: loadError, loading } = useAdminInventory();
  const item = data?.items.find((i) => i.id === id);
  const [saved, setSaved] = useState<AdminItem | null>(null);
  // Bumped to remount the form from the saved listing on "Keep editing",
  // so its photos start from what's now on disk.
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState(true);

  if (loading) return <div className="h-40 animate-pulse rounded bg-black/5" />;
  if (loadError) return <ErrorNote error={loadError} />;
  const current = saved ?? item;
  if (!current) {
    return (
      <div>
        <BackToList />
        <p className="mt-6 text-muted">That listing isn&apos;t in the catalog anymore.</p>
        <PillLink to="/admin/list/edit" tone="outline" className="mt-4">
          Pick another
        </PillLink>
      </div>
    );
  }

  if (!editing && saved) {
    return (
      <div className="mx-auto max-w-xl">
        <BackToList />
        <AdminPageHeader
          title="Saved"
          description="Saved to the catalog. It reaches the shop when you deploy."
        />
        <div className="mt-6 max-w-xs">
          <ProductCard item={saved} sold={saved.remaining === 0} />
        </div>
        <div className="mt-8">
          <DeployPanel compact />
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <PillButton
            tone="outline"
            onClick={() => {
              setRound((r) => r + 1);
              setEditing(true);
              window.scrollTo({ top: 0 });
            }}
          >
            Keep editing
          </PillButton>
          <PillLink to="/admin/list/edit" tone="outline">
            Edit another listing
          </PillLink>
          <PillLink to="/admin/list" tone="outline">
            Back to List
          </PillLink>
        </div>
      </div>
    );
  }

  return (
    <EditForm
      key={`${current.id}-${round}`}
      item={current}
      onSaved={(after) => {
        setSaved(after);
        setEditing(false);
        window.scrollTo({ top: 0 });
      }}
    />
  );
}

function EditForm({ item, onSaved }: { item: AdminItem; onSaved: (after: AdminItem) => void }) {
  const [values, setValues] = useState<ListingValues>(() => listingValues(item));
  const picker = usePhotoPicker(item.images);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSaving(true);

    const form = new FormData();
    appendListing(values, form);
    picker.appendTo(form);

    try {
      const after = await updateListing(item.id, form);
      if (after.images[0]) await imageReady(after.images[0]);
      // Quantity can change here, so recompute what's left: units sold
      // online are the gap between the old quantity and old remaining.
      const soldOnline = item.quantity - item.remaining;
      onSaved({ ...after, remaining: Math.max(after.quantity - soldOnline, 0) });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the listing.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      <Link to="/admin/list/edit" className="inline-block text-sm text-muted hover:text-ink">
        &larr; Pick a different listing
      </Link>
      <AdminPageHeader
        title="Edit Listing"
        description="Change anything below, then save. The link to the listing stays the same."
      />

      <form onSubmit={submit} className="mt-6 space-y-5">
        <ListingFields values={values} onChange={setValues} />

        <PhotoPicker
          picker={picker}
          coverHint="The first photo is the one on shop cards. Removed photos stay on the live shop until you deploy."
        />

        <ErrorNote error={error} />

        <div className="flex flex-wrap gap-2">
          <PillButton type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Changes"}
          </PillButton>
          <PillLink to="/admin/list" tone="outline">
            Cancel
          </PillLink>
        </div>
      </form>
    </div>
  );
}
