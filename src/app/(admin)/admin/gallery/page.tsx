import { WebsiteEditor } from "@/components/admin/website-editor";
import { website } from "@/services/website.service";
import { adminSales } from "@/lib/admin-sales";

export default async function Page(){
  const [rows,sales]=await Promise.all([website("gallery"),adminSales()]);
  return <WebsiteEditor kind="gallery" rows={rows} canEdit={!!sales?.full}/>;
}
