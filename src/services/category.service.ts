import { categories } from "@/data/categories";
import { website } from "./website.service";

export async function getCategories() {
  return (await website("categories")).map((row) => ({
    id: categories.find((c) => c.slug === row.id)?.id ?? row.id,
    slug: row.id,
    name: row.title,
    description: row.description,
    image: row.image,
  }));
}

export async function getCategoryBySlug(slug: string) {
  return (
    (await getCategories()).find((category) => category.slug === slug) ?? null
  );
}
