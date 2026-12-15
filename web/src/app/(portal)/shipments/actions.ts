"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { savedView, savedViewFilters } from "@clienthub/contracts";
import { z } from "zod";
import { bff } from "@/lib/bff";
import { requireSession } from "@/lib/session";

export async function saveView(form: FormData) {
  const user = await requireSession();
  const name = String(form.get("name") ?? "").trim();
  const filters = savedViewFilters.parse({
    status: form.get("status") || undefined,
    q: form.get("q") || undefined,
    late: form.get("late") === "true" ? true : undefined,
  });
  if (!name) return;
  await bff(user, "/views", savedView, { method: "POST", body: { name: name.slice(0, 60), filters } });
  revalidatePath("/shipments");
}

export async function deleteView(form: FormData) {
  const user = await requireSession();
  const id = z.coerce.number().int().parse(form.get("id"));
  await bff(user, `/views/${id}`, z.unknown(), { method: "DELETE" });
  revalidatePath("/shipments");
  redirect("/shipments");
}
