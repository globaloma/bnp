"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Journey } from "@/lib/order-journey";
import type { OrderWithMerchant } from "@/lib/data/fulfillment-center";
import { NextStep } from "@/app/fc/orders/orders-client";

/** Accept / Decline (or whatever comes next), then a way into the dashboard. */
export function ReviewActions({
  lines,
  journey,
  startDeclining,
}: {
  lines: OrderWithMerchant[];
  journey: Journey;
  startDeclining: boolean;
}) {
  const router = useRouter();
  return (
    <>
      <NextStep lines={lines} journey={journey} startDeclining={startDeclining} onDone={() => router.refresh()} />
      <p className="mt-5 text-sm">
        <Link href="/fc/orders" className="font-semibold text-teal-700 hover:underline">
          Open the FC dashboard
        </Link>
      </p>
    </>
  );
}
