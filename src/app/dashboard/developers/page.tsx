import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthedPartner } from "@/lib/data/partner";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/dashboard/ui";
import { ApiKeysClient, type ApiKeyRow } from "./api-keys-client";

export const metadata: Metadata = { title: "API keys" };

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";

export default async function DevelopersPage() {
  const auth = await getAuthedPartner();
  if (!auth?.partner) redirect("/login");
  if (auth.partner.role !== "merchant") redirect("/dashboard");

  // api_keys is service-role only; scope to the signed-in merchant by id.
  // Never select key_hash: it is not needed here and must not reach the client.
  const { data } = await createAdminClient()
    .from("api_keys")
    .select("id, name, environment, key_prefix, scopes, last_used_at, revoked_at, created_at")
    .eq("partner_id", auth.partner.id)
    .order("created_at", { ascending: false });

  return (
    <>
      <PageHeader
        title="API keys"
        description="Connect your own systems or an integration partner to BNP through the API."
      />
      <div className="flex max-w-4xl flex-col gap-6">
        <ApiKeysClient keys={(data ?? []) as ApiKeyRow[]} baseUrl={`${SITE_URL}/api/v1`} />
      </div>
    </>
  );
}
