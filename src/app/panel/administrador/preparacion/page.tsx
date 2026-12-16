import PreparationPage from "@/app/panel/juez-general/preparacion/page";
import { requireRole } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preparación deportiva · Administrador" };

export default async function AdminPreparationPage(props: Parameters<typeof PreparationPage>[0]) {
  await requireRole("administrador");
  return PreparationPage(props);
}
