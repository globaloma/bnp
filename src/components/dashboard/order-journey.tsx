import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { JOURNEY_TONE, type Journey } from "@/lib/order-journey";

/** One-word journey state, e.g. "Rider assigned". */
export function JourneyBadge({ journey }: { journey: Journey }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold", JOURNEY_TONE[journey.tone])}>
      {journey.label}
    </span>
  );
}

/** "Delivery" or "Pickup" tag. */
export function FulfilmentTag({ journey }: { journey: Journey }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        journey.fulfilment === "pickup" ? "border-gold text-navy" : "border-teal text-teal-700",
      )}
    >
      {journey.fulfilment === "pickup" ? "Pickup" : "Delivery"}
    </span>
  );
}

/** The steps as a horizontal tracker, with the reached ones ticked. */
export function JourneyTracker({ journey, className }: { journey: Journey; className?: string }) {
  const stopped = journey.exception === "declined" || journey.exception === "cancelled";
  const problem = journey.exception && !stopped;
  return (
    <ol className={cn("flex w-full items-start", className)} aria-label="Order progress">
      {journey.steps.map((step, i) => {
        const done = i <= journey.reached;
        const current = i === journey.reached;
        const failedHere = problem && current;
        const last = i === journey.steps.length - 1;
        return (
          <li key={step.key} className="flex min-w-0 flex-1 flex-col items-center text-center" aria-current={current ? "step" : undefined}>
            <div className="flex w-full items-center">
              <span className={cn("h-0.5 flex-1", i === 0 ? "invisible" : done ? "bg-teal" : "bg-stone")} />
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold",
                  failedHere
                    ? "border-destructive bg-destructive text-white"
                    : done
                      ? "border-teal bg-teal text-white"
                      : "border-stone bg-card text-mist",
                )}
              >
                {failedHere ? <X className="size-3.5" /> : done ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cn("h-0.5 flex-1", last ? "invisible" : i < journey.reached ? "bg-teal" : "bg-stone")} />
            </div>
            <span
              className={cn(
                "mt-1 px-0.5 text-[10px] leading-tight",
                current ? "font-semibold text-navy" : done ? "text-graphite" : "text-mist",
              )}
            >
              {failedHere ? journey.label : step.label}
            </span>
          </li>
        );
      })}
      {stopped ? <li className="sr-only">{journey.label}</li> : null}
    </ol>
  );
}
