"use server";

import { revalidatePath } from "next/cache";
import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function markAllRead() {
  const profile = await getProfile();
  if (!profile) return;
  const supabase = await createClient();
  await supabase.from("notifications").update({ is_read: true }).eq("user_id", profile.id).eq("is_read", false);
  revalidatePath("/", "layout");
}

export async function setTaskStatus(form: FormData) {
  const profile = await getProfile();
  if (!profile) return;
  const supabase = await createClient();
  const status = String(form.get("status"));
  const allowed = profile.role === "agent" ? ["pending", "in_progress", "done"] : ["pending", "in_progress", "done", "cancelled"];
  if (!allowed.includes(status)) return;
  await supabase.from("tasks").update({ status }).eq("id", String(form.get("id")));
  revalidatePath("/", "layout");
}

const MUTE_ERRORS: Record<string, string> = {
  auth: "لازم تسجّل دخول الأول",
  invalid_minutes: "المدة دي مش مظبوطة",
  no_profile: "مش لاقي حسابك",
};

/** Mutes the caller's notifications (migration 0070). minutes: 0 = unmute, -1 = until turned back on. */
export async function setNotificationsMute(minutes: number): Promise<{ ok: true; until: string | null } | { error: string }> {
  const profile = await getProfile();
  if (!profile) return { error: MUTE_ERRORS.auth };
  const m = Math.trunc(Number(minutes));
  if (!Number.isFinite(m) || m < -1) return { error: MUTE_ERRORS.invalid_minutes };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_notifications_mute", { p_minutes: m });
  if (error) {
    const known = Object.keys(MUTE_ERRORS).find((k) => error.message.includes(k));
    // A missing function means migration 0070 isn't applied yet; show the real message instead of a vague one.
    return { error: known ? MUTE_ERRORS[known] : error.message };
  }
  revalidatePath("/", "layout");
  return { ok: true, until: (data as string | null) ?? null };
}
