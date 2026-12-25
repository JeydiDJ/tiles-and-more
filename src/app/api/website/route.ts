import { requireAdminApiUser } from "@/lib/admin-auth";
import { adminSales } from "@/lib/admin-sales";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { website } from "@/services/website.service";
import { uploadProductImage } from "@/services/storage.service";
import { validateImageFile } from "@/lib/storage";

export async function POST(request: Request) {
  const { error } = await requireAdminApiUser();
  if (error) return error;
  const fail = (error: string, status = 400) =>
    Response.json({ error }, { status });
  if (!(await adminSales())?.full)
    return fail("Full administrator access required.", 403);
  const form = await request.formData();
  const value = (k: string) => String(form.get(k) ?? "").trim();
  const kind = value("kind");
  if (kind !== "gallery" && kind !== "collections" && kind !== "categories")
    return fail("Unknown section.");
  const title = value("title"),
    description = value("description"),
    highlight = value("highlight");
  if (
    !title ||
    title.length > 160 ||
    description.length > 2500 ||
    highlight.length > 500
  )
    return fail("Check the title and description.");
  const existing = (await website(kind)).find((row) => row.id === value("id"));
  if (!existing && (value("id") || kind === "categories"))
    return fail("Choose an existing entry.");
  const id = existing?.id || crypto.randomUUID();
  const db = createSupabaseAdminClient();
  let image = existing?.image ?? "";
  const file = form.get("image");
  if (kind === "gallery" && file instanceof File && file.size) {
    try {
      validateImageFile(file);
      const signature = Buffer.from(
        await file.slice(0, 12).arrayBuffer(),
      ).toString("hex");
      if (
        !/^(89504e470d0a1a0a|ffd8ff|52494646........57454250|........6674797061766966)/.test(
          signature,
        )
      )
        return fail("Invalid image format.");
      const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      const safe = new File([file], "gallery." + ext, { type: file.type });
      image = (
        await uploadProductImage(
          safe,
          "gallery",
          crypto.randomUUID(),
          "application",
        )
      ).url;
    } catch {
      return fail(
        "Image upload failed. Check the file and product media bucket.",
      );
    }
  }
  if (kind === "gallery" && !image && !existing)
    return fail("Select a gallery image.");
  const { error: saveError } = await db
    .from("website_content")
    .upsert(
      { kind, id, title, description, highlight, image },
      { onConflict: "kind,id" },
    );
  if (saveError)
    return fail("Cannot publish. Check the website_content migration.", 503);
  return Response.json({ id });
}
