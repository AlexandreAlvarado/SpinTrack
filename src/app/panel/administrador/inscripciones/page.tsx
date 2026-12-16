import RegistrationsPage from "@/components/registrations-page";
export const dynamic = "force-dynamic";
export default async function Page(props: { searchParams: Promise<Record<string,string|string[]|undefined>> }) { return RegistrationsPage({ ...props, role: "administrador" }); }
