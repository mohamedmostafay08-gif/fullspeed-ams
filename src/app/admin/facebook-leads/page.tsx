import { Inbox, MessageCircle, Settings2, X } from "lucide-react";
import { addCompanyKeyword, assignFacebookLead, assignLineCrmLead, assignLineCrmMany, deleteCompanyKeyword, dismissFacebookLead, dismissLineCrmLead, saveAutoAssign } from "@/app/actions/integrations";
import { getConfig } from "@/lib/app-config";
import { PageHeader } from "@/components/app-shell";
import { StateForm } from "@/components/state-form";
import { Empty, formatDate } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/action-form";
import Link from "next/link";

type Field = { name?: string; values?: string[] };
type Payload = { field_data?: Field[]; campaign_name?: string; ad_name?: string } | null;

const NAME = new Set(["full_name", "full name", "الاسم", "الاسم بالكامل"]);
const PHONE = new Set(["phone_number", "phone", "رقم الهاتف", "الموبايل"]);

/** Pulls the name, phone and the other answers out of a Graph API lead. */
function readLead(p: Payload) {
  let name = "";
  let first = "";
  let last = "";
  let phone = "";
  const answers: [string, string][] = [];
  for (const f of p?.field_data ?? []) {
    const key = (f.name ?? "").toLowerCase();
    const value = (f.values ?? []).join("، ");
    if (NAME.has(key)) name = value;
    else if (key === "first_name") first = value;
    else if (key === "last_name") last = value;
    else if (PHONE.has(key)) phone = value;
    else if (value) answers.push([f.name ?? "", value]);
  }
  return { name: name || [first, last].filter(Boolean).join(" "), phone, answers };
}

type LineLead = { id?: string; name?: string; phone?: string; source?: string; channel?: string; ad_name?: string; campaign_name?: string; owner_name?: string; owner_email?: string; notes?: string; first_message?: string; matched_from?: string; [k: string]: unknown };
type WaMsg = { phone: string; direction: string; kind: string; body: string | null; created_at: string };
type PastLead = { id: string; phone: string; status: string; created_at: string; companies: { name: string } | null };
// Shown in their own spot (or admin-only), so the «all data» list skips them.
const SHOWN = new Set(["name", "phone", "owner_name", "owner_email", "notes", "first_message"]);
type Company = { id: string; name: string; slug: string | null; keywords: string[] };

/** The company whose name, code or keyword appears in the campaign or ad name, if exactly one does (same rule as company_guess in the database). */
function guessCompany(companies: Company[], text: string) {
  const hay = text.toLowerCase();
  const has = (k: string | null, min: number) => Boolean(k && k.trim().length >= min && hay.includes(k.trim().toLowerCase()));
  const hits = companies.filter((c) => has(c.name, 3) || has(c.slug, 3) || c.keywords.some((k) => has(k, 2)));
  return hits.length === 1 ? hits[0].id : "";
}

function CompanySelect({ companies, value, placeholder }: { companies: Company[]; value: string; placeholder: string }) {
  return (
    <select name="company_id" defaultValue={value} className="input min-w-40 flex-1" required>
      <option value="" disabled>{placeholder}</option>
      {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

/** Leads waiting for a company: Facebook form leads from unlinked forms, and LineCRM (WhatsApp ads) leads. */
export default async function FacebookLeadsPage() {
  const t = await getT();
  const me = await requireRole("admin", "manager");
  const db = await createClient();
  const [eventsRes, companiesRes, formsRes, lineRes, keywordsRes, cfg] = await Promise.all([
    db.from("meta_lead_events").select("leadgen_id, form_id, payload, created_at").eq("status", "unmapped").order("created_at", { ascending: false }).limit(200),
    db.from("companies").select("id, name, slug").eq("is_active", true).order("name"),
    db.from("meta_lead_forms").select("form_id"),
    db.from("linecrm_events").select("id, details, created_at").eq("status", "queued").order("created_at", { ascending: false }).limit(300),
    db.from("company_keywords").select("id, company_id, keyword").order("created_at"),
    getConfig(),
  ]);
  const keywords = keywordsRes.data ?? [];
  const companies = ((companiesRes.data ?? []) as Omit<Company, "keywords">[]).map((c) => ({ ...c, keywords: keywords.filter((k) => k.company_id === c.id).map((k) => k.keyword) }));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const autoOn = cfg.auto_assign_by_campaign === "1";
  const linked = new Set((formsRes.data ?? []).map((f) => f.form_id));
  const events = (eventsRes.data ?? []).filter((e) => !linked.has(e.form_id ?? ""));
  const lineLeads = (lineRes.data ?? []).map((e) => {
    const d = e.details as { data?: LineLead } | LineLead | null;
    return { id: e.id, created_at: e.created_at, lead: ((d && "data" in d ? d.data : d) ?? {}) as LineLead };
  });
  // The WhatsApp chat and any earlier application by the same number: that's where the company they want shows up.
  const phones = [...new Set(lineLeads.map((l) => l.lead.phone).filter((p): p is string => Boolean(p)))];
  const [waRes, pastRes] = phones.length
    ? await Promise.all([
        db.from("wa_messages").select("phone, direction, kind, body, created_at").in("phone", phones).order("created_at").limit(3000),
        db.from("leads").select("id, phone, status, created_at, companies(name)").in("phone", phones).order("created_at", { ascending: false }).limit(1000),
      ])
    : [{ data: [] }, { data: [] }];
  const chats = new Map<string, WaMsg[]>();
  for (const m of (waRes.data ?? []) as WaMsg[]) chats.set(m.phone, [...(chats.get(m.phone) ?? []), m]);
  const past = new Map<string, PastLead[]>();
  for (const l of (pastRes.data ?? []) as unknown as PastLead[]) past.set(l.phone, [...(past.get(l.phone) ?? []), l]);
  // One group per campaign, biggest first, so a whole campaign can go to one company at once.
  const groups = [...lineLeads.reduce((m, l) => {
    const key = l.lead.campaign_name || l.lead.ad_name || "";
    m.set(key, [...(m.get(key) ?? []), l]);
    return m;
  }, new Map<string, typeof lineLeads>())].sort((a, b) => b[1].length - a[1].length);

  return (
    <>
      <PageHeader
        title={t("ليدز مستنية توزيع")}
        subtitle={t("ليدز الواتساب من LineCRM وليدز الفورمز اللي مش مربوطة بشركة — اختار لكل ليد الشركة بتاعته، وهيتوزع على أجنت أوتوماتيك")}
      />
      <details className="card mb-6">
        <summary className="flex cursor-pointer items-center gap-2 font-bold"><Settings2 size={18} className="text-zinc-500" /> {t("التوزيع الأوتوماتيك وكلمات الشركات")}
          <span className={`badge ms-auto ${autoOn ? "bg-emerald-100 text-emerald-800" : "bg-zinc-100 text-zinc-600"}`}>{autoOn ? t("الأوتوماتيك شغّال") : t("الأوتوماتيك مقفول")}</span>
        </summary>
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div className="space-y-2 text-sm">
            <p className="text-zinc-500">{t("لو اسم شركة واحدة بس (أو كلمة من كلماتها) مكتوب في اسم الحملة أو الإعلان، الليد يدخل عليها على طول ويتوزع من غير ما يستنى هنا. لو مفيش أو أكتر من شركة، يستنى هنا.")}</p>
            {me.role === "admin" ? (
              <StateForm action={saveAutoAssign} className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" name="enabled" defaultChecked={autoOn} className="size-4 accent-brand-600" /> {t("وزّع أوتوماتيك لما الشركة تتعرف من اسم الحملة")}
                </label>
              </StateForm>
            ) : (
              <p className="text-xs text-zinc-400">{t("الأدمن بس يقدر يشغّل أو يقفل الأوتوماتيك")}</p>
            )}
          </div>
          <div className="space-y-3 text-sm">
            <p className="text-zinc-500">{t("كلمات إضافية لكل شركة (زي «بريد فاست»): لو الكلمة موجودة في اسم الحملة أو الإعلان، الشركة تتعرف.")}</p>
            <StateForm action={addCompanyKeyword} submitLabel={t("ضيف الكلمة")} resetOnSuccess className="flex flex-wrap items-center gap-2">
              <CompanySelect companies={companies} value="" placeholder={t("الشركة")} />
              <input name="keyword" className="input min-w-40 flex-1" placeholder={t("الكلمة")} required minLength={2} maxLength={60} />
            </StateForm>
            {keywords.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {keywords.map((k) => (
                  <li key={k.id} className="badge flex items-center gap-1 bg-zinc-100 text-zinc-700">
                    <span>{companyName.get(k.company_id) ?? "—"}: {k.keyword}</span>
                    <ActionForm action={deleteCompanyKeyword}>
                      <input type="hidden" name="id" value={k.id} />
                      <button aria-label={t("امسح")} className="text-zinc-400 hover:text-rose-600"><X size={12} /></button>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </details>
      {events.length === 0 && lineLeads.length === 0 && <Empty>{t("مفيش ليدز مستنية دلوقتي")}</Empty>}

      {lineLeads.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 flex items-center gap-2 font-bold"><MessageCircle size={18} className="text-emerald-600" /> {t("من إعلانات الواتساب (LineCRM)")} <span className="num text-sm text-zinc-500">({lineLeads.length})</span></h2>
          <div className="space-y-6">
            {groups.map(([campaign, items]) => {
              const guess = guessCompany(companies, `${items[0].lead.campaign_name ?? ""} ${items[0].lead.ad_name ?? ""}`);
              return (
                <div key={campaign || "—"} className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-zinc-50 p-3">
                    <p className="min-w-0 flex-1 text-sm font-semibold">{campaign || t("من غير حملة")} <span className="num text-zinc-500">({items.length})</span></p>
                    {items.length > 1 && (
                      <StateForm action={assignLineCrmMany} submitLabel={t("دخّل الـ {0} كلهم", items.length)} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="event_ids" value={items.map((i) => i.id).join(",")} />
                        <CompanySelect companies={companies} value={guess} placeholder={t("الشركة")} />
                      </StateForm>
                    )}
                  </div>
              {/* Compact rows: who, where from, first message, then the company and the button on the same line. */}
              <ul className="card divide-y divide-(--card-edge) p-0">
                {items.map(({ id, created_at, lead }) => (
                  <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                    <div className="w-44 min-w-0">
                      <p className="truncate font-semibold">{lead.name || t("من غير اسم")}</p>
                      <p className="num text-xs text-zinc-500" dir="ltr">{lead.phone || "—"}</p>
                    </div>
                    <div className="min-w-0 flex-1 basis-56 text-xs text-zinc-500">
                      <p className="truncate">{[lead.ad_name, me.role === "admin" ? lead.owner_name : undefined].filter(Boolean).join(" · ") || "—"}</p>
                      {(lead.notes || lead.first_message) && <p className="truncate text-zinc-700" title={lead.notes || lead.first_message}>{(lead.notes || lead.first_message || "").replace(/^whatsapp:\s*/, "")}</p>}
                    </div>
                    <span className="num text-xs text-zinc-400">{formatDate(created_at)}</span>
                    <div className="flex items-center gap-2">
                      <StateForm action={assignLineCrmLead} submitLabel={t("دخّله")} className="flex items-center gap-2">
                        <input type="hidden" name="event_id" value={id} />
                        <CompanySelect companies={companies} value={guessCompany(companies, `${lead.campaign_name ?? ""} ${lead.ad_name ?? ""}`)} placeholder={t("الشركة")} />
                      </StateForm>
                      <ActionForm action={dismissLineCrmLead}>
                        <input type="hidden" name="event_id" value={id} />
                        <button className="btn-ghost btn-sm text-zinc-500" aria-label={t("تجاهل")} title={t("تجاهل")}><X size={14} /></button>
                      </ActionForm>
                    </div>
                    <LineDetails
                      t={t}
                      lead={lead}
                      admin={me.role === "admin"}
                      chat={lead.phone ? chats.get(lead.phone) ?? [] : []}
                      past={lead.phone ? past.get(lead.phone) ?? [] : []}
                      guess={companyName.get(guessCompany(companies, `${lead.campaign_name ?? ""} ${lead.ad_name ?? ""}`)) ?? null}
                    />
                  </li>
                ))}
              </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {events.length > 0 && (
        <section>
          <h2 className="mb-3 flex items-center gap-2 font-bold"><Inbox size={18} className="text-sky-600" /> {t("من فورمز فيسبوك")} <span className="num text-sm text-zinc-500">({events.length})</span></h2>
        <ul className="grid gap-4 lg:grid-cols-2">
          {events.map((e) => {
            const lead = readLead(e.payload as Payload);
            const p = e.payload as Payload;
            return (
              <li key={e.leadgen_id} className="card space-y-3">
                <div className="flex items-start gap-3">
                  <Inbox size={18} className="mt-1 text-sky-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{lead.name || t("من غير اسم")}</p>
                    <p className="num text-sm text-zinc-600" dir="ltr">{lead.phone || "—"}</p>
                  </div>
                  <span className="num text-xs text-zinc-400">{formatDate(e.created_at)}</span>
                </div>
                {lead.answers.length > 0 && (
                  <dl className="grid gap-1 text-sm">
                    {lead.answers.slice(0, 6).map(([q, a]) => (
                      <div key={q} className="flex gap-2">
                        <dt className="text-zinc-500">{q}:</dt>
                        <dd className="font-medium">{a}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <p className="text-xs text-zinc-400">
                  {t("فورم")} <span className="num" dir="ltr">{e.form_id}</span>
                  {p?.campaign_name ? ` · ${p.campaign_name}` : ""}
                  {p?.ad_name ? ` · ${p.ad_name}` : ""}
                </p>
                <div className="flex flex-wrap items-start gap-2">
                  <StateForm action={assignFacebookLead} submitLabel={t("دخّله على الشركة")} className="flex flex-1 flex-wrap items-center gap-2">
                    <input type="hidden" name="leadgen_id" value={e.leadgen_id} />
                    <CompanySelect companies={companies} value="" placeholder={t("الشركة")} />
                  </StateForm>
                  <ActionForm action={dismissFacebookLead}>
                    <input type="hidden" name="leadgen_id" value={e.leadgen_id} />
                    <button className="btn-ghost text-sm text-zinc-500">{t("تجاهل")}</button>
                  </ActionForm>
                </div>
              </li>
            );
          })}
        </ul>
        </section>
      )}
    </>
  );
}

/** Under each WhatsApp lead: every field LineCRM sent, the company hints, and the chat so far. */
function LineDetails({ t, lead, admin, chat, past, guess }: { t: Awaited<ReturnType<typeof getT>>; lead: LineLead; admin: boolean; chat: WaMsg[]; past: PastLead[]; guess: string | null }) {
  const fields = Object.entries(lead).filter(([k, v]) => !SHOWN.has(k) && v !== null && v !== undefined && v !== "" && typeof v !== "object");
  return (
    <details className="group w-full basis-full">
      <summary className="cursor-pointer list-none text-xs font-semibold text-brand-700 hover:underline">
        <span className="group-open:hidden">👁 {t("البيانات كاملة والمحادثة ({0} رسالة)", chat.length)}</span>
        <span className="hidden group-open:inline">{t("اقفل التفاصيل")}</span>
      </summary>
      <div className="mt-3 grid gap-4 rounded-xl bg-zinc-50 p-3 text-sm lg:grid-cols-2">
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-xs font-semibold text-zinc-500">🏢 {t("الشركة اللي مقدم عليها")}</p>
            {guess ? (
              <p className="font-semibold text-emerald-700">{t("من اسم الحملة/الإعلان: {0}", guess)}</p>
            ) : (
              <p className="text-amber-700">{lead.campaign_name || lead.ad_name ? t("اسم الحملة مش بيطابق شركة واحدة — اقرا المحادثة") : t("LineCRM مبعتش اسم حملة أو إعلان — الشركة بتبان من المحادثة")}</p>
            )}
            {past.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs">
                {past.map((l) => (
                  <li key={l.id}>
                    {t("قدّم قبل كده على {0}", l.companies?.name ?? "—")} · {formatDate(l.created_at)} ·{" "}
                    <Link href={`/admin/leads/${l.id}`} className="font-semibold text-brand-700 hover:underline">{t("افتح الليد")}</Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Info label={t("الاسم")}>{lead.name || "—"}</Info>
            <Info label={t("الرقم")}><span dir="ltr" className="num">{lead.phone || "—"}</span></Info>
            {lead.campaign_name && <Info label={t("الحملة")}>{lead.campaign_name}</Info>}
            {lead.ad_name && <Info label={t("الإعلان")}>{lead.ad_name}</Info>}
            {fields.filter(([k]) => k !== "campaign_name" && k !== "ad_name").map(([k, v]) => <Info key={k} label={k}>{String(v)}</Info>)}
            {admin && (lead.owner_name || lead.owner_email) && <Info label={`🔒 ${t("صاحبه في LineCRM")}`}>{lead.owner_name || lead.owner_email}</Info>}
          </dl>
          {(lead.first_message || lead.notes) && (
            <div>
              <p className="mb-1 text-xs font-semibold text-zinc-500">{t("أول رسالة")}</p>
              <p className="whitespace-pre-wrap">{(lead.first_message || lead.notes || "").replace(/^whatsapp:\s*/, "")}</p>
            </div>
          )}
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-zinc-500">💬 {t("محادثة الواتساب")}</p>
          {chat.length === 0 ? (
            <p className="text-xs text-zinc-500">{t("مفيش رسايل متسجلة للرقم ده")}</p>
          ) : (
            <ul className="max-h-72 space-y-1.5 overflow-y-auto">
              {chat.map((m, i) => (
                <li key={i} className={`max-w-[85%] rounded-2xl px-3 py-1.5 ${m.direction === "in" ? "me-auto bg-white ring-1 ring-zinc-200" : "ms-auto bg-emerald-50 text-emerald-900"}`}>
                  <p className="whitespace-pre-wrap break-words">{m.body || (m.kind !== "text" ? `📎 ${m.kind}` : "—")}</p>
                  <p className="num text-[10px] text-zinc-400">{formatDate(m.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </details>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
