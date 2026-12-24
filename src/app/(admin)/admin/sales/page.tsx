import { SalesWorkspace } from "@/components/admin/sales/workspace";
import { getAdminRoute } from "@/lib/admin-path";

export default function SalesPage() {
  return <SalesWorkspace accountingUrl={getAdminRoute("/accounting")} />;
}
