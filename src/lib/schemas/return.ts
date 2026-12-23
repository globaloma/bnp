import { z } from "zod";

export const returnSchema = z.object({
  orderRef: z.string().trim().min(1, "Select an order").max(40),
  kind: z.enum(["damaged", "missing", "wrong_item", "lost", "other"], { message: "Choose what happened" }),
  reason: z.string().trim().min(5, "Describe the issue").max(1000),
  imageUrl: z.string().trim().max(600).optional(),
});

export type ActionResult =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };
