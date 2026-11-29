"use client";

import { useActionState, useMemo, useState } from "react";
import { Loader2, MapPin, UserRoundCog } from "lucide-react";
import { qualifyLead } from "@/app/actions/acquisition";
import { assignLeadManually } from "@/app/actions/assignment";
import { useLocale, useT } from "@/lib/i18n/client";
import { placeName, VEHICLES, type Governorate, type Region } from "@/lib/types";

type Agent = { id: string; name: string };

/**
 * Straight from a lead card on «التوزيع»: governorate → area → vehicle dropdowns, and hand the lead to one agent.
 * The place form reuses qualify_lead (0060) and sends the licence/age it already has, so they're kept as they are.
 */
export function LeadQuickEdit(p: {
  leadId: string;
  governorateId: number | null;
  regionId: number | null;
  vehicle: string | null;
  hasLicense: boolean | null;
  age: number | null;
  currentAgent: string | null;
  companyAgents: Agent[];
  otherAgents: Agent[];
  governorates: Governorate[];
  regions: Region[];
  canAssign: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const [placeState, placeAction, placing] = useActionState(qualifyLead, undefined);
  const [assignState, assignAction, assigning] = useActionState(assignLeadManually, undefined);
  const [gov, setGov] = useState(p.governorateId ? String(p.governorateId) : "");
  const areas = useMemo(() => p.regions.filter((r) => String(r.governorate_id) === gov), [p.regions, gov]);
  // A vehicle typed in by a form that isn't in our list still shows, so saving doesn't wipe it.
  const vehicles = p.vehicle && !(VEHICLES as readonly string[]).includes(p.vehicle) ? [p.vehicle, ...VEHICLES] : [...VEHICLES];
  const id = p.leadId.slice(0, 8);

  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
      <form action={placeAction} className="grid gap-2 sm:grid-cols-3">
        <input type="hidden" name="id" value={p.leadId} />
        <input type="hidden" name="has_license" value={p.hasLicense === true ? "yes" : p.hasLicense === false ? "no" : ""} />
        <input type="hidden" name="age" value={p.age ?? ""} />
        <fieldset disabled={placing} className="contents">
          <div>
            <label className="label" htmlFor={`gov-${id}`}>{t("المحافظة")}</label>
            <select id={`gov-${id}`} name="governorate_id" className="input" value={gov} onChange={(e) => setGov(e.target.value)}>
              <option value="">—</option>
              {p.governorates.map((g) => <option key={g.id} value={g.id}>{placeName(g, locale)}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={`area-${id}`}>{t("المنطقة")}</label>
            <select
              id={`area-${id}`}
              name="region_id"
              className="input"
              disabled={!gov || areas.length === 0}
              key={gov}
              defaultValue={gov === String(p.governorateId ?? "") && p.regionId ? String(p.regionId) : ""}
            >
              <option value="">{gov && areas.length === 0 ? t("مفيش مناطق متسجلة") : "—"}</option>
              {areas.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={`veh-${id}`}>{t("المركبة")}</label>
            <select id={`veh-${id}`} name="vehicle" className="input" defaultValue={p.vehicle ?? ""}>
              <option value="">—</option>
              {vehicles.map((v) => <option key={v} value={v}>{t(v)}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <button className="btn-primary btn-sm" disabled={placing}>
              {placing ? <Loader2 size={15} className="animate-spin" /> : <MapPin size={15} />} {t("احفظ المكان والمركبة")}
            </button>
            {placeState?.error && <p role="alert" className="text-sm text-rose-600">{placeState.error}</p>}
            {placeState?.ok && <p className="text-sm text-emerald-600">{placeState.ok}</p>}
          </div>
        </fieldset>
      </form>

      {p.canAssign && (
        <form action={assignAction} className="flex min-w-64 flex-col gap-2 rounded-xl bg-zinc-50 p-3 lg:max-w-xs">
          <input type="hidden" name="ids" value={p.leadId} />
          <label className="label mb-0 flex items-center gap-1.5" htmlFor={`agent-${id}`}><UserRoundCog size={15} /> {t("وزّعه مانوال على")}</label>
          <select id={`agent-${id}`} name="agent_id" required defaultValue="" className="input" disabled={assigning}>
            <option value="" disabled>{t("اختار الأجنت…")}</option>
            {p.currentAgent && <option value="none">{t("شيله من الأجنت (مش متوزع)")}</option>}
            {p.companyAgents.length > 0 && (
              <optgroup label={t("أجنتس الشركة")}>
                {p.companyAgents.filter((a) => a.id !== p.currentAgent).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </optgroup>
            )}
            {p.otherAgents.length > 0 && (
              <optgroup label={t("باقي الأجنتس")}>
                {p.otherAgents.filter((a) => a.id !== p.currentAgent).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </optgroup>
            )}
          </select>
          <button className="btn-primary btn-sm" disabled={assigning}>
            {assigning && <Loader2 size={15} className="animate-spin" />} {t("وزّع")}
          </button>
          {assignState?.error && <p role="alert" className="text-sm text-rose-600">{assignState.error}</p>}
          {assignState?.ok && <p className="text-sm text-emerald-600">{assignState.ok}</p>}
        </form>
      )}
    </div>
  );
}
