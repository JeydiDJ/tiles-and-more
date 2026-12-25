import { requireAdminApiUser } from "@/lib/admin-auth";
import { adminSales } from "@/lib/admin-sales";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { CRM_ATTACHMENTS_BUCKET } from "@/lib/storage";

export async function GET(request: Request) {
  const { error } = await requireAdminApiUser();
  if (error) return error;
  if (!(await adminSales())?.full)
    return Response.json({ error: "Full sales access required." }, { status: 403 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^[a-f0-9-]{36}$/i.test(id))
    return Response.json({ error: "Invalid file." }, { status: 400 });

  const db = createSupabaseAdminClient();
  const { data: file, error: lookupError } = await db
    .from("crm_opportunity_attachments")
    .select("storage_path,file_name,file_type,opportunity_id")
    .eq("id", id)
    .maybeSingle();
  if (lookupError || !file?.storage_path)
    return Response.json({ error: "File unavailable." }, { status: 404 });
  if (
    file.file_type !== "application/pdf" &&
    !file.file_name?.toLowerCase().endsWith(".pdf")
  )
    return Response.json({ error: "This file is not a PDF." }, { status: 400 });

  const { data, error: signError } = await db.storage
    .from(CRM_ATTACHMENTS_BUCKET)
    .createSignedUrl(file.storage_path, 60);
  if (signError || !data?.signedUrl)
    return Response.json({ error: "Could not open the PDF." }, { status: 503 });
  return Response.redirect(data.signedUrl, 302);
}
