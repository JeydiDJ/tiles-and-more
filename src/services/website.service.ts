import { gallery } from "@/data/gallery";
import { collections } from "@/data/collections";
import { categories } from "@/data/categories";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { cache } from "react";

export type Kind = "categories" | "collections" | "gallery";
export type Content = {
  id: string;
  title: string;
  description: string;
  highlight: string;
  image: string;
};
const defaults: Record<Kind, Content[]> = {
  gallery: gallery.map((r) => ({ ...r, image: "", highlight: "" })),
  collections: collections.map((r) => ({
    id: r.id,
    title: r.name,
    description: r.summary,
    highlight: r.highlight,
    image: "",
  })),
  categories: categories.map((r) => ({
    id: r.slug,
    title: r.name,
    description: r.description,
    highlight: "",
    image: r.image,
  })),
};

export const website = cache(async (kind: Kind) => {
  if (!hasSupabaseEnv()) return defaults[kind];
  const db = await createSupabaseServerClient();
  const rows = new Map(defaults[kind].map((r) => [r.id, r]));
  const [categoriesResult, { data, error }] = await Promise.all([
    kind === "categories"
      ? db.from("categories").select("name,slug").order("name")
      : null,
    db
      .from("website_content")
      .select("id,title,description,highlight,image")
      .eq("kind", kind)
      .order("created_at", { ascending: false }),
  ]);
  if (categoriesResult) {
    const { data } = categoriesResult;
    for (const c of data ?? [])
      if (c.slug && c.name)
        rows.set(c.slug, {
          id: c.slug,
          title: c.name,
          description: "",
          highlight: "",
          image: "",
          ...rows.get(c.slug),
        });
  }
  if (error) console.warn("Website content unavailable", error.code);
  const additions: Content[] = [];
  for (const row of data ?? []) {
    if (rows.has(row.id)) rows.set(row.id, row);
    else if (kind !== "categories") additions.push(row);
  }
  return [...additions, ...rows.values()];
});
