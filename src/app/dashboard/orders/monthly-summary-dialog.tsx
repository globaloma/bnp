"use client";

import { useMemo, useState, useTransition } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import type { Order } from "@/types/db";
import { naira } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  buildOrderSummaryCsv,
  monthLabel,
  monthsWithOrders,
  ordersForMonth,
  summarizeOrders,
  summaryFileName,
} from "@/lib/order-summary";
import { setMonthlySummaryEmail } from "./actions";

export function MonthlySummaryDialog({
  orders,
  autoEmail,
}: {
  orders: Order[];
  autoEmail: boolean;
}) {
  const months = useMemo(() => monthsWithOrders(orders), [orders]);
  const [month, setMonth] = useState(() => months[0] ?? "");
  const [auto, setAuto] = useState(autoEmail);
  const [pending, startTransition] = useTransition();

  const monthOrders = useMemo(
    () => (month ? ordersForMonth(orders, month) : []),
    [orders, month],
  );
  const stats = useMemo(() => summarizeOrders(monthOrders), [monthOrders]);

  function download() {
    if (!month || monthOrders.length === 0) return;
    const csv = buildOrderSummaryCsv(monthOrders, monthLabel(month));
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = summaryFileName(month);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function toggleAuto(next: boolean) {
    setAuto(next);
    startTransition(async () => {
      const res = await setMonthlySummaryEmail(next);
      if (res.ok) {
        toast.success(
          next
            ? "You'll get your order summary by email each month"
            : "Monthly summary email turned off",
        );
      } else {
        setAuto(!next);
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="lg" />}>
        <FileSpreadsheet className="size-4" />
        Monthly summary
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Monthly order summary</DialogTitle>
        </DialogHeader>

        {months.length === 0 ? (
          <p className="text-sm text-graphite">
            You don&apos;t have any orders yet. Once orders come in, you can
            download a summary of any month here.
          </p>
        ) : (
          <>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-[0.06em] text-mist">
              Month
            </label>
            <select
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="mb-4 h-10 w-full rounded-md border border-stone bg-white px-2.5 text-sm text-navy outline-none focus-visible:border-teal"
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>

            <div className="mb-4 grid grid-cols-2 gap-3 rounded-lg border border-stone bg-white p-3 text-sm">
              <div>
                <div className="text-xs text-mist">Orders</div>
                <div className="font-semibold text-navy">{stats.orders}</div>
              </div>
              <div>
                <div className="text-xs text-mist">Items</div>
                <div className="font-semibold text-navy">{stats.items}</div>
              </div>
              <div>
                <div className="text-xs text-mist">Delivered</div>
                <div className="font-semibold text-navy">{stats.delivered}</div>
              </div>
              <div>
                <div className="text-xs text-mist">Total value</div>
                <div className="font-semibold text-navy">{naira(stats.totalValue)}</div>
              </div>
            </div>

            <Button onClick={download} disabled={monthOrders.length === 0} className="w-full">
              <Download className="size-4" />
              Download {monthLabel(month)} (CSV)
            </Button>
          </>
        )}

        <label className="mt-4 flex items-start gap-2 border-t border-stone pt-4 text-sm text-graphite">
          <input
            type="checkbox"
            checked={auto}
            disabled={pending}
            onChange={(e) => toggleAuto(e.target.checked)}
            className="mt-0.5 size-4 rounded border-stone"
          />
          <span>
            Email me a summary of the previous month&apos;s orders automatically,
            at the start of every month.
          </span>
        </label>
      </DialogContent>
    </Dialog>
  );
}
