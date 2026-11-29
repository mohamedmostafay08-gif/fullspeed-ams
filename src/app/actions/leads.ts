"use server";

import { REJECT_REASONS, VEHICLES, type Governorate, type Region, type RejectReason } from "@/lib/types";
import { getGeo } from "@/lib/data";
import type { T } from "@/lib/i18n/translate";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfile } from "@/lib/auth";
import { isValidEgyptMobile, normalizePhone, readCustomFields } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";
import type { FormField, LeadStatus } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { cairoLocalToIso } from "@/lib/time";
import { requiredFieldsError } from "@/lib/status-rules";

export type LeadFormState = { error?: string; duplicateOf?: string } | undefined;

const STATUSES: LeadStatus[] = ["new", "no_answer", "contacted", "interview", "documents", "hired", "rejected"];

export async function createLead(_prev: LeadFormState, form: FormData): Promise<LeadFormState> {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");
  const supabase = await createClient();

  const companyId = String(form.get("company_id") ?? "");
  const { data: company } = await supabase.from("companies").select("id, form_schema, is_active").eq("id", companyId).single();
  if (!company?.is_active) return { error: t("اختار شركة") };

  const fullName = String(form.get("full_name") ?? "").trim();
  const phone = normalizePhone(String(form.get("phone") ?? ""));
  if (fullName.length < 3) return { error: t("اكتب اسم المتقدم كامل") };
  if (!isValidEgyptMobile(phone)) return { error: t("رقم الموبايل غير صحيح (لازم 11 رقم ويبدأ بـ 01)") };

  const { data: custom, errors } = readCustomFields(company.form_schema as FormField[], form);
  if (errors.length) return { error: errors.join(" · ") };

  const { data: banned } = await supabase.rpc("blacklist_reason", { p_phone: phone });
  if (banned) return { error: t("الرقم ده في البلاك ليست — {0}", banned) };

  if (form.get("allow_duplicate") !== "1") {
    const { data: taken } = await supabase.rpc("lead_phone_taken", { p_company: companyId, p_phone: phone });
    if (taken) return { error: t("الرقم ده متسجل قبل كده على نفس الشركة"), duplicateOf: "1" };
  }

  const staff = profile.role !== "agent";
  const chosenAgent = String(form.get("agent_id") ?? "");
  const governorate = Number(form.get("governorate_id")) || null;
  const region = Number(form.get("region_id")) || null;

  const { data: lead, error } = await supabase
    .from("leads")
    .insert({
      company_id: companyId,
      agent_id: staff ? chosenAgent || null : profile.id,
      full_name: fullName,
      phone,
      governorate_id: governorate,
      region_id: region,
      form_data: custom,
      notes: String(form.get("notes") ?? "").trim() || null,
      source: String(form.get("source") ?? "manual").slice(0, 40) || "manual",
      created_by: profile.id,
    })
    .select("id")
    .single();
  if (error) {
    if (error.message.includes("BLACKLISTED")) return { error: t("الرقم ده في البلاك ليست — {0}", "") };
    return { error: requiredFieldsError(t, error.message) ?? t("مقدرتش أحفظ الليد — اتأكد إنك متعين على الشركة دي") };
  }

  revalidatePath("/", "layout");
  redirect(staff ? `/admin/leads/${lead.id}` : `/agent/leads/${lead.id}`);
}

export async function updateLead(form: FormData) {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");
  const supabase = await createClient();
  const id = String(form.get("id"));
  const patch: Record<string, unknown> = {};

  const status = form.get("status") as LeadStatus | null;
  if (status && STATUSES.includes(status)) patch.status = status;
  if (form.has("notes")) patch.notes = String(form.get("notes")).trim() || null;
  if (profile.role !== "agent" && form.has("agent_id")) {
    // Only reassign when the choice actually changed.
    const wanted = String(form.get("agent_id")) || null;
    const { data: current } = await supabase.from("leads").select("agent_id").eq("id", id).maybeSingle();
    if (current && wanted !== current.agent_id) patch.agent_id = wanted;
  }

  if (Object.keys(patch).length) {
    const { error } = await supabase.from("leads").update(patch).eq("id", id);
    if (error) throw new Error(requiredFieldsError(t, error.message) ?? t("مقدرتش أعدل الليد"));
  }
  revalidatePath("/", "layout");
}

// ───────── Calling workflow ─────────
export type CallOutcome = "answered" | "no_answer" | "callback" | "interview" | "rejected" | "hired";
export type CallResult = { error?: string; ok?: boolean };

/** Activity-log lines (Arabic keys; translated when shown). */
const OUTCOME_NOTE: Record<CallOutcome, string> = {
  answered: "📞 رد واتكلمنا",
  no_answer: "📵 مردش",
  callback: "⏰ طلب نكلمه بعدين",
  interview: "📅 اتحدد معاد مقابلة",
  rejected: "✋ رفض / مش مناسب",
  hired: "🎉 اشتغل",
};
const OPEN: LeadStatus[] = ["new", "no_answer"];

function futureIso(local: string | null): string | null {
  const iso = local ? cairoLocalToIso(local) : null;
  return iso && new Date(iso).getTime() > Date.now() - 5 * 60_000 ? iso : null;
}

// ───────── Area and vehicle asked with the interview ─────────
type Supa = Awaited<ReturnType<typeof createClient>>;

/** What the booking form needs: the fields the «interview» status rule asks for, what the lead already has, and the lists. */
export type InterviewPrereqs = {
  required: string[];
  governorateId: number | null;
  regionId: number | null;
  vehicle: string | null;
  governorates: Governorate[];
  regions: Region[];
};

export async function interviewPrereqs(leadId: string): Promise<InterviewPrereqs | null> {
  const profile = await getProfile();
  if (!profile) return null;
  const supabase = await createClient();
  const [{ data: lead }, { data: rule }, geo] = await Promise.all([
    supabase.from("leads").select("governorate_id, region_id, form_data").eq("id", leadId).maybeSingle(),
    supabase.from("lead_status_rules").select("required").eq("status", "interview").maybeSingle(),
    getGeo(),
  ]);
  if (!lead) return null;
  const vehicle = (lead.form_data as Record<string, unknown> | null)?.vehicle;
  return {
    required: ((rule?.required ?? []) as string[]).filter((f) => ["governorate_id", "region_id", "vehicle"].includes(f)),
    governorateId: lead.governorate_id,
    regionId: lead.region_id,
    vehicle: typeof vehicle === "string" && vehicle ? vehicle : null,
    ...geo,
  };
}

/**
 * Reads governorate / area / vehicle sent with an interview booking and returns the columns to save
 * in the same update as the interview, so the status rule sees them. Fields not sent are left as they are.
 */
async function qualifyPatch(supabase: Supa, id: string, form: FormData, t: T): Promise<{ patch: Record<string, unknown> } | { error: string }> {
  const patch: Record<string, unknown> = {};
  const has = (k: string) => form.has(k);
  const val = (k: string) => String(form.get(k) ?? "").trim();
  if (has("governorate_id")) {
    const gov = val("governorate_id") ? Number(val("governorate_id")) : null;
    const reg = gov && val("region_id") ? Number(val("region_id")) : null;
    if ((gov !== null && !Number.isInteger(gov)) || (reg !== null && !Number.isInteger(reg))) return { error: t("اختار المحافظة والمنطقة من القايمة") };
    if (reg !== null) {
      const { data: ok } = await supabase.from("regions").select("id").eq("id", reg).eq("governorate_id", gov!).maybeSingle();
      if (!ok) return { error: t("المنطقة دي مش في المحافظة اللي اخترتها") };
    }
    patch.governorate_id = gov;
    patch.region_id = reg;
  }
  if (has("vehicle") && val("vehicle")) {
    const vehicle = val("vehicle");
    if (!(VEHICLES as readonly string[]).includes(vehicle)) return { error: t("اختار المركبة من القايمة") };
    const { data: cur } = await supabase.from("leads").select("form_data").eq("id", id).maybeSingle();
    patch.form_data = { ...((cur?.form_data as Record<string, unknown> | null) ?? {}), vehicle };
  }
  return { patch };
}

/** One call attempt: bumps attempts, moves the status and (re)schedules. */
export async function recordCall(form: FormData): Promise<CallResult> {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");
  const supabase = await createClient();
  const id = String(form.get("id") ?? "");
  const outcome = String(form.get("outcome") ?? "") as CallOutcome;
  if (!Object.hasOwn(OUTCOME_NOTE, outcome)) return { error: t("حصلت مشكلة، جرّب تاني") };

  const { data: lead } = await supabase.from("leads").select("id, status, attempts").eq("id", id).maybeSingle();
  if (!lead) return { error: t("مقدرتش أعدل الليد") };
  const status = lead.status as LeadStatus;
  const patch: Record<string, unknown> = { attempts: lead.attempts + 1, last_contact_at: new Date().toISOString(), callback_at: null };

  if (outcome === "answered" && OPEN.includes(status)) patch.status = "contacted";
  if (outcome === "no_answer" && OPEN.includes(status)) patch.status = "no_answer";
  if (outcome === "callback") {
    const at = futureIso(String(form.get("at") ?? ""));
    if (!at) return { error: t("اختار معاد صحيح في المستقبل") };
    patch.callback_at = at;
    if (OPEN.includes(status)) patch.status = "contacted";
  }
  if (outcome === "interview") {
    const at = futureIso(String(form.get("at") ?? ""));
    if (!at) return { error: t("اختار معاد صحيح في المستقبل") };
    const q = await qualifyPatch(supabase, id, form, t);
    if ("error" in q) return { error: q.error };
    Object.assign(patch, q.patch);
    patch.status = "interview";
    patch.interview_at = at;
    patch.interview_place = String(form.get("place") ?? "").trim().slice(0, 200) || null;
  }
  if (outcome === "rejected") {
    const reason = String(form.get("reason") ?? "");
    if (!Object.hasOwn(REJECT_REASONS, reason)) return { error: t("اختار سبب الرفض") };
    patch.status = "rejected";
    patch.reject_reason = reason;
  }
  if (outcome === "hired") patch.status = "hired";

  let { error } = await supabase.from("leads").update(patch).eq("id", id);
  // Until the database has the reject_reason column, save the rejection without it (the reason still goes in the log).
  if ((error?.code === "PGRST204" || error?.code === "42703") && "reject_reason" in patch) {
    delete patch.reject_reason;
    ({ error } = await supabase.from("leads").update(patch).eq("id", id));
  }
  if (error) return { error: requiredFieldsError(t, error.message) ?? t("مقدرتش أعدل الليد") };
  const reasonNote = outcome === "rejected" ? ` — ${REJECT_REASONS[String(form.get("reason")) as RejectReason]}` : "";
  const { error: outcomeError } = await supabase.rpc("log_lead_note", { p_lead: id, p_note: OUTCOME_NOTE[outcome] + reasonNote });
  const note = String(form.get("note") ?? "").trim();
  const noteError = note ? (await supabase.rpc("log_lead_note", { p_lead: id, p_note: note })).error : null;
  revalidatePath("/", "layout");
  const logError = outcomeError ?? noteError;
  if (logError) return { error: `${t("النتيجة اتحفظت بس النوت متسجلتش")}: ${logError.message}` };
  return { ok: true };
}

/** Set or clear the call-back / interview from the lead page. */
export async function scheduleLead(_prev: { error?: string; ok?: string } | undefined, form: FormData) {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");
  const supabase = await createClient();
  const id = String(form.get("id") ?? "");
  const kind = String(form.get("kind") ?? "");
  const patch: Record<string, unknown> = {};
  let note = "";

  if (kind === "callback" || kind === "interview") {
    const at = futureIso(String(form.get("at") ?? ""));
    if (!at) return { error: t("اختار معاد صحيح في المستقبل") };
    if (kind === "callback") {
      patch.callback_at = at;
      note = OUTCOME_NOTE.callback;
    } else {
      const { data: current } = await supabase.from("leads").select("status").eq("id", id).maybeSingle();
      if (current?.status === "hired" || current?.status === "rejected") return { error: t("الليد ده مقفول — مفيش مقابلات جديدة.") };
      const q = await qualifyPatch(supabase, id, form, t);
      if ("error" in q) return { error: q.error };
      Object.assign(patch, q.patch);
      patch.interview_at = at;
      patch.interview_place = String(form.get("place") ?? "").trim().slice(0, 200) || null;
      patch.status = "interview";
      note = OUTCOME_NOTE.interview;
    }
  } else if (kind === "clear_callback") patch.callback_at = null;
  else if (kind === "clear_interview") {
    patch.interview_at = null;
    patch.interview_place = null;
  } else return { error: t("حصلت مشكلة، جرّب تاني") };

  const { error } = await supabase.from("leads").update(patch).eq("id", id);
  if (error) return { error: requiredFieldsError(t, error.message) ?? t("مقدرتش أعدل الليد") };
  const noteError = note ? (await supabase.rpc("log_lead_note", { p_lead: id, p_note: note })).error : null;
  revalidatePath("/", "layout");
  if (noteError) return { error: `${t("اتحفظ بس النوت متسجلتش")}: ${noteError.message}` };
  return { ok: t("تم الحفظ") };
}

export async function logWhatsApp(leadId: string, title: string) {
  const profile = await getProfile();
  if (!profile) return;
  const supabase = await createClient();
  await supabase.rpc("log_lead_note", { p_lead: leadId, p_note: `💬 واتساب: ${title}`.slice(0, 200) });
  revalidatePath(`/agent/leads/${leadId}`);
  revalidatePath(`/admin/leads/${leadId}`);
}

export async function deleteDocument(form: FormData) {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  const supabase = await createClient();
  const id = String(form.get("id") ?? "");
  const { data: doc } = await supabase.from("lead_documents").select("id, path").eq("id", id).maybeSingle();
  if (!doc) return;
  // Remove the file only when the row was really deleted (only the uploader or staff may).
  const { data: gone } = await supabase.from("lead_documents").delete().eq("id", id).select("id");
  if (gone?.length) await supabase.storage.from("lead-docs").remove([doc.path]);
  revalidatePath("/", "layout");
}

export async function clearSchedule(form: FormData) {
  await scheduleLead(undefined, form);
}

/** Called when the agent returns from the phone app; duration = time spent away. */
export async function logCall(leadId: string, startedAt: string, durationS: number) {
  const profile = await getProfile();
  if (!profile) return;
  const supabase = await createClient();
  const seconds = Math.max(0, Math.min(14_400, Math.round(durationS)));
  const started = Number.isNaN(Date.parse(startedAt)) ? new Date() : new Date(startedAt);
  const { error } = await supabase.from("call_logs").insert({ lead_id: leadId, agent_id: profile.id, started_at: started.toISOString(), duration_s: seconds });
  if (!error) {
    const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    await supabase.rpc("log_lead_note", { p_lead: leadId, p_note: `⏱️ مدة المكالمة ${mmss}` });
  }
}

// ───────── After the hire ─────────
const HIRE_STAGES = ["first_order", "active7", "active30", "left", "undo"] as const;

/** Marks a hired captain's next step (first order / 7 days / 30 days / left). */
export async function setHireStage(_prev: { error?: string; ok?: string } | undefined, form: FormData): Promise<{ error?: string; ok?: string }> {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");
  const stage = String(form.get("stage") ?? "") as (typeof HIRE_STAGES)[number];
  if (!HIRE_STAGES.includes(stage)) return { error: t("اختيار غير صحيح") };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_hire_stage", {
    p_lead: String(form.get("id") ?? ""),
    p_stage: stage,
    p_reason: String(form.get("reason") ?? "").trim() || null,
  });
  if (error || data !== "ok") return { error: data === "not_hired" ? t("الليد لازم يكون «اشتغل» الأول") : t("مقدرتش أحفظ — جرّب تاني") };
  revalidatePath("/", "layout");
  return { ok: t("تم الحفظ") };
}

// ───────── Bulk actions from the leads table ─────────
const UUID_RE = /^[0-9a-f-]{36}$/i;

/** Hands the ticked leads to one agent (or takes them off everyone) in a single update. RLS still decides which rows a person may touch. */
export async function bulkAssignLeads(_prev: { error?: string; ok?: string } | undefined, form: FormData): Promise<{ error?: string; ok?: string }> {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (profile.role === "agent" || profile.role === "performance") return { error: t("مش مسموح") };
  const ids = [...new Set(form.getAll("ids").map(String).filter((id) => UUID_RE.test(id)))].slice(0, 200);
  if (ids.length === 0) return { error: t("اختار ليدز الأول") };
  const target = String(form.get("agent_id") ?? "");
  if (target !== "none" && !UUID_RE.test(target)) return { error: t("اختار الأجنت") };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("leads")
    .update({ agent_id: target === "none" ? null : target })
    .in("id", ids)
    .select("id");
  if (error) return { error: requiredFieldsError(t, error.message) ?? error.message };
  revalidatePath("/admin/leads");
  revalidatePath("/admin/companies/[id]", "page");
  return { ok: t("اتنقل {0} ليد", data?.length ?? 0) };
}
