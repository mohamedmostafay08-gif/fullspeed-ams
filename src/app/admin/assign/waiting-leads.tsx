import Link from "next/link";
import { ExternalLink, MessageCircle, Phone } from "lucide-react";
import { LeadQuickEdit } from "@/components/lead-quick-edit";
import { CompanyLogo, Empty, StatusBadge, formatDate } from "@/components/ui";
import { getGeo } from "@/lib/data";
import { formatFieldValue } from "@/lib/forms";
import { getLocale, getT } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { placeName, type FormField, type LeadStatus } from "@/lib/types";

const PAGE_SIZE = 25;
type Agent = { id: string; name: string };
type Lead = {
  id: string;
  full_name: string;
  phone: string;
  status: string;
  source: string;
  campaign_name: string | null;
  ad_name: string | null;
  created_at: string;
  notes: string | null;
  attempts: number;
  form_data: Record<string, unknown> | null;
  company_id: string;
  agent_id: string | null;
  governorate_id: number | null;
  region_id: number | null;
  has_license: boolean | null;
  age: number | null;
  companies: { name: string; logo_path: string | null; form_schema: FormField[] | null } | null;
  governorates: { name_ar: string; name_en: string | null } | null;
  regions: { name_ar: string } | null;
  agent: { full_name: string } | null;
};
type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/**
 * The leads themselves on «التوزيع»: each card opens to the lead's full data, the area/vehicle dropdowns,
 * and a manual hand-out to one agent. Waiting (no agent) leads by default; «كل الليدز» to move held ones too.
 */
export async function WaitingLeads({
  sp,
  companies,
  agentsByCompany,
  allAgents,
  canAssign,
}: {
  sp: Sp;
  companies: { id: string; name: string }[];
  agentsByCompany: Map<string, Agent[]>;
  allAgents: Agent[];
  canAssign: boolean;
}) {
  const [t, locale] = await Promise.all([getT(), getLocale()]);
  const supabase = await createClient();
  const show = one(sp.show) === "all" ? "all" : "waiting";
  const company = /^[0-9a-f-]{36}$/i.test(one(sp.company)) ? one(sp.company) : "";
  const q = one(sp.q).replace(/[%,()*\\]/g, "").trim();
  const page = Math.max(1, Number(one(sp.page)) || 1);

  let query = supabase
    .from("leads")
    .select(
      "id, full_name, phone, status, source, campaign_name, ad_name, created_at, notes, attempts, form_data, company_id, agent_id, governorate_id, region_id, has_license, age, companies(name, logo_path, form_schema), governorates(name_ar, name_en), regions(name_ar), agent:profiles!leads_agent_id_fkey(full_name)",
      { count: "exact" },
    )
    .not("status", "in", "(hired,rejected)")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (show === "waiting") query = query.is("agent_id", null);
  if (company) query = query.eq("company_id", company);
  if (q) query = query.or(`full_name.ilike.%${q}%,phone.ilike.%${q}%`);
  const [{ data, count, error }, geo] = await Promise.all([query, getGeo()]);
  const leads = (data ?? []) as unknown as Lead[];
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams();
    const next = { show, company, q, page: "1", ...patch };
    if (next.show !== "waiting") p.set("show", next.show);
    if (next.company) p.set("company", next.company);
    if (next.q) p.set("q", next.q);
    if (next.page !== "1") p.set("page", next.page);
    const s = p.toString();
    return s ? `?${s}#leads` : "#leads";
  };

  return (
    <section id="leads" className="card mt-6 scroll-mt-24">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="me-2 font-semibold">📋 {show === "waiting" ? t("الليدز المستنية") : t("كل الليدز المفتوحة")} <span className="num text-zinc-500">({count ?? 0})</span></h2>
        <Link href={href({ show: "waiting" })} className={`chip ${show === "waiting" ? "border-(--fg) bg-(--fg) text-(--surface)" : ""}`}>{t("مستنية أجنت")}</Link>
        <Link href={href({ show: "all" })} className={`chip ${show === "all" ? "border-(--fg) bg-(--fg) text-(--surface)" : ""}`}>{t("كل الليدز")}</Link>
      </div>
      <form method="get" action="#leads" className="mb-4 flex flex-wrap items-end gap-2">
        {show !== "waiting" && <input type="hidden" name="show" value={show} />}
        <label className="min-w-48 flex-1">
          <span className="label">{t("الشركة")}</span>
          <select name="company" defaultValue={company} className="input">
            <option value="">{t("كل الشركات")}</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="min-w-48 flex-1">
          <span className="label">{t("بحث بالاسم أو الرقم")}</span>
          <input name="q" defaultValue={q} className="input" />
        </label>
        <button className="btn-primary">{t("اعرض")}</button>
      </form>
      <p className="mb-3 text-xs text-zinc-500">{t("دوس على أي ليد تشوف بياناته كلها، تحدد المحافظة والمنطقة والمركبة، أو توزّعه مانوال على أجنت.")}</p>

      {error ? (
        <p role="alert" className="text-sm text-rose-600">{t("مقدرتش أجيب الليدز: {0}", error.message)}</p>
      ) : leads.length === 0 ? (
        <Empty>{show === "waiting" ? t("🎉 مفيش ليدز مستنية بالفلتر ده") : t("مفيش ليدز بالفلتر ده")}</Empty>
      ) : (
        <ul className="space-y-2">
          {leads.map((l) => {
            const c = l.companies;
            const schema = c?.form_schema ?? [];
            const fd = l.form_data ?? {};
            const keys = new Set(schema.map((f) => f.key));
            const extra = Object.keys(fd).filter((k) => !keys.has(k) && !k.startsWith("_"));
            const vehicle = typeof fd.vehicle === "string" && fd.vehicle ? fd.vehicle : null;
            const place = [placeName(l.governorates, locale), l.regions?.name_ar].filter(Boolean).join(" · ");
            const companyAgents = agentsByCompany.get(l.company_id) ?? [];
            const linked = new Set(companyAgents.map((a) => a.id));
            return (
              <li key={l.id}>
                <details className="group rounded-2xl border border-zinc-200 bg-white open:ring-2 open:ring-brand-200">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-3">
                    <CompanyLogo name={c?.name ?? "—"} src={c?.logo_path ?? null} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{l.full_name}</p>
                      <p className="text-xs text-zinc-500">
                        <span dir="ltr" className="num">{l.phone}</span> · {c?.name ?? "—"} · {place || <span className="text-amber-700">{t("من غير محافظة")}</span>}
                        {" · "}{vehicle ? t(vehicle) : <span className="text-amber-700">{t("من غير مركبة")}</span>}
                      </p>
                    </div>
                    <span className="text-xs text-zinc-500">{l.agent?.full_name ?? <span className="badge bg-rose-50 text-rose-700">{t("غير معيّن")}</span>}</span>
                    <StatusBadge status={l.status as LeadStatus} />
                    <span className="num text-[11px] text-zinc-400">{formatDate(l.created_at)}</span>
                  </summary>
                  <div className="space-y-4 border-t border-zinc-100 p-3">
                    <div className="flex flex-wrap gap-2">
                      <Link href={`/admin/leads/${l.id}`} className="btn-primary btn-sm"><ExternalLink size={15} /> {t("افتح الليد")}</Link>
                      <a href={`tel:${l.phone}`} className="btn-ghost btn-sm"><Phone size={15} /> {t("اتصال")}</a>
                      <a href={`https://wa.me/2${l.phone}`} target="_blank" rel="noreferrer" className="btn-ghost btn-sm"><MessageCircle size={15} /> {t("واتساب")}</a>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:grid-cols-4">
                      <Field label={t("المصدر")}>{l.source}</Field>
                      {l.campaign_name && <Field label={t("الكامبين")}>{l.campaign_name}</Field>}
                      {l.ad_name && <Field label={t("الإعلان")}>{l.ad_name}</Field>}
                      <Field label={t("تاريخ التسجيل")}>{formatDate(l.created_at)}</Field>
                      <Field label={t("محاولات الاتصال")}><span className="num">{l.attempts}</span></Field>
                      <Field label={t("رخصة سارية؟")}>{l.has_license === null ? "—" : l.has_license ? t("أيوه") : t("لأ")}</Field>
                      <Field label={t("السن")}><span className="num">{l.age ?? "—"}</span></Field>
                      {schema.filter((f) => f.key !== "vehicle").map((f) => (
                        <Field key={f.key} label={f.label}>{formatFieldValue(f, fd[f.key])}</Field>
                      ))}
                      {extra.filter((k) => !["vehicle", "has_license", "age"].includes(k)).map((k) => (
                        <Field key={k} label={k}>{formatFieldValue(undefined, fd[k])}</Field>
                      ))}
                      {l.notes && <div className="col-span-full"><Field label={t("ملاحظات")}>{l.notes}</Field></div>}
                    </dl>
                    <LeadQuickEdit
                      leadId={l.id}
                      governorateId={l.governorate_id}
                      regionId={l.region_id}
                      vehicle={vehicle}
                      hasLicense={l.has_license}
                      age={l.age}
                      currentAgent={l.agent_id}
                      companyAgents={companyAgents}
                      otherAgents={allAgents.filter((a) => !linked.has(a.id))}
                      governorates={geo.governorates}
                      regions={geo.regions}
                      canAssign={canAssign}
                    />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-2 text-sm">
          {page > 1 && <Link className="btn-ghost" href={href({ page: String(page - 1) })}>{t("السابق")}</Link>}
          <span className="text-zinc-500">{t("صفحة")} {page} {t("من")} {pages}</span>
          {page < pages && <Link className="btn-ghost" href={href({ page: String(page + 1) })}>{t("التالي")}</Link>}
        </div>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
