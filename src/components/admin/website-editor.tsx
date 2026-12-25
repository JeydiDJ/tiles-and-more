"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Content, Kind } from "@/services/website.service";

export function WebsiteEditor({
  kind,
  rows,
  canEdit,
}: {
  kind: Kind;
  rows: Content[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const field =
    "grid gap-1 text-sm font-medium [&_input]:rounded-xl [&_input]:border [&_input]:p-3 [&_textarea]:rounded-xl [&_textarea]:border [&_textarea]:p-3";
  const entry = rows.find((r) => r.id === editing);
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm uppercase tracking-[.18em] text-[#77737e]">
            Website
          </p>
          <h1 className="mt-2 text-3xl font-semibold capitalize">
            {kind[0].toUpperCase() + kind.slice(1)}
          </h1>
        </div>
        {canEdit && kind !== "categories" && (
          <button
            disabled={busy}
            className="rounded-xl bg-[var(--brand)] px-4 py-2 text-white"
            onClick={() => {
              setEditing("");
              setMessage("");
            }}
          >
            Add {kind === "gallery" ? "image" : "collection"}
          </button>
        )}
      </div>
      <p className="text-sm text-[#6f6a75]">
        {!canEdit ? "Publishing requires full administrator access. " : ""}
        {kind === "categories"
          ? "Adjust catalog display names and descriptions. Product assignments and URLs stay unchanged."
          : kind === "gallery"
            ? "Published images appear in Gallery and Projects."
            : "Published collections appear in the catalog."}
      </p>
      <p role="status">{message}</p>
      {editing !== null && (
        <form
          key={editing}
          className="grid gap-4 rounded-3xl border bg-white p-5"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            data.set("id", editing);
            data.set("kind", kind);
            setBusy(true);
            setMessage("Publishing…");
            try {
              const result = await fetch("/api/website", {
                method: "POST",
                body: data,
              });
              if (!result.ok)
                throw Error(
                  result.status === 413
                    ? "Choose a smaller image."
                    : (await result.json()).error,
                );
              setEditing(null);
              setMessage("Published");
              router.refresh();
            } catch (err) {
              setMessage(err instanceof Error ? err.message : "Publish failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className={field}>
            Title
            <input
              required
              name="title"
              maxLength={160}
              defaultValue={entry?.title}
            />
          </label>
          <label className={field}>
            Description
            <textarea
              rows={3}
              name="description"
              maxLength={2500}
              defaultValue={entry?.description}
            />
          </label>
          {kind === "collections" && (
            <label className={field}>
              Highlight
              <input
                name="highlight"
                maxLength={500}
                defaultValue={entry?.highlight}
              />
            </label>
          )}
          {kind === "gallery" && (
            <label className={field}>
              Project image
              <input
                type="file"
                required={!entry}
                name="image"
                accept="image/jpeg,image/png,image/webp,image/avif"
              />
            </label>
          )}
          <div className="flex gap-4">
            <button
              disabled={busy}
              className="rounded-xl bg-[var(--brand)] px-4 py-2 text-white"
            >
              Publish
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="divide-y rounded-3xl border bg-white px-5">
        {rows.map((r) => (
          <div
            key={r.id}
            className="flex items-center justify-between gap-3 py-4"
          >
            <div>
              <h2 className="font-semibold">{r.title}</h2>
              <p className="text-sm text-[#6f6a75]">{r.description}</p>
            </div>
            {canEdit && (
              <button
                className="rounded-xl border px-4 py-2 text-sm"
                disabled={busy}
                onClick={() => {
                  setEditing(r.id);
                  setMessage("");
                  window.scrollTo(0, 0);
                }}
              >
                Edit
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
