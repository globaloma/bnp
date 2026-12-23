"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { decideClaim } from "./actions";

export function ClaimDecision({ id }: { id: string }) {
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  const decide = (status: "Approved" | "Rejected" | "Resolved") =>
    start(async () => {
      const r = await decideClaim(id, status, note);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone pt-3">
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        placeholder="Note for the merchant (needed to reject)"
        className="h-9 min-w-56 flex-1 rounded-md border border-stone bg-white px-3 text-sm"
      />
      <Button size="sm" disabled={pending} onClick={() => decide("Approved")}>
        Approve
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => decide("Resolved")}>
        Resolved
      </Button>
      <Button size="sm" variant="destructive" disabled={pending || note.trim().length < 3} onClick={() => decide("Rejected")}>
        Reject
      </Button>
    </div>
  );
}
