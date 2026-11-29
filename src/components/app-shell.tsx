import { LogOut } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";

export { BrandMark };
import { SignOutForm } from "@/components/sign-out-form";
import { BottomNav, Breadcrumb, HistoryNav, RailToggle, SideNav, type NavItem } from "@/components/nav-links";
import { cookies } from "next/headers";
import { NotificationBell } from "@/components/notification-bell";
import { CommandPalette } from "@/components/command-palette";
import { ROLE_LABELS, type Profile } from "@/lib/types";
import { PrefsControls } from "@/components/prefs";
import { InstallButton } from "@/components/pwa";
import { CallReturnWatcher } from "@/components/call-timer";
import { QuickAdd } from "@/components/quick-add";
import { TableLabels } from "@/components/table-labels";
import { getT, getTheme } from "@/lib/i18n/server";

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
}

export async function AppShell({
  profile,
  nav,
  unread,
  notificationsHref,
  extraSearch = [],
  banner,
  readOnly = false,
  children,
}: {
  profile: Profile;
  nav: NavItem[];
  unread: number;
  notificationsHref: string;
  /** Pages that aren't in the menu but should still come up in quick search. */
  extraSearch?: { href: string; label: string; group?: string }[];
  /** Strip above the header, e.g. «شوف كأجنت». */
  banner?: React.ReactNode;
  /** «شوف كأجنت»: no sign-out button (the banner has the way out). */
  readOnly?: boolean;
  children: React.ReactNode;
}) {
  const [t, theme, jar] = await Promise.all([getT(), getTheme(), cookies()]);
  const rail = jar.get("nav")?.value === "rail";
  return (
    <div className="min-h-screen md:flex">
      <aside
        data-rail={rail || undefined}
        className="app-side hidden border-e border-(--glass-line) bg-(--side-bg) backdrop-blur-2xl backdrop-saturate-150 md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col"
      >
        <div className="side-head flex items-center gap-3 px-5 pt-6 pb-6">
          <BrandMark />
          <div className="nav-text min-w-0 flex-1 leading-tight">
            <p className="font-extrabold tracking-tight">Full Speed</p>
            <p className="text-[11px] font-medium text-zinc-500">Acquisition</p>
          </div>
          <RailToggle initial={rail} />
        </div>
        <SideNav items={nav} />
        <div className="mt-auto p-3">
          <div className="side-me glass flex items-center gap-3 rounded-2xl p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-linear-to-br from-brand-400 to-brand-600 text-sm font-bold text-white shadow-[0_6px_16px_-6px_rgba(249,115,22,0.8)]">{initials(profile.full_name)}</span>
            <div className="nav-text min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{profile.full_name}</p>
              <p className="text-[11px] text-zinc-500">{t(ROLE_LABELS[profile.role])}</p>
            </div>
            {!readOnly && <SignOutForm>
              <button className="nav-text rounded-lg p-2 text-zinc-500 transition hover:bg-rose-50 hover:text-rose-600" aria-label={t("خروج")} title={t("خروج")}>
                <LogOut size={16} />
              </button>
            </SignOutForm>}
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1 overflow-x-clip pb-28 md:pb-0">
        {banner}
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-(--glass-line) bg-(--side-bg) px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-2.5 backdrop-blur-2xl backdrop-saturate-150 md:gap-3 md:px-8 md:py-3">
          <div className="flex min-w-0 items-center gap-2.5 md:hidden">
            <BrandMark small />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-extrabold">{profile.full_name.split(" ")[0]}</p>
              <p className="truncate text-[11px] text-zinc-500">{t(ROLE_LABELS[profile.role])}</p>
            </div>
          </div>
          <HistoryNav />
          <Breadcrumb items={nav} />
          <div className="ms-auto flex items-center gap-1">
            <QuickAdd role={profile.role} />
            <CommandPalette
              pages={[...nav.map(({ href, label, group }) => ({ href, label, group })), ...extraSearch]}
              leadBase={profile.role === "performance" ? null : profile.role === "agent" ? "/agent/leads" : "/admin/leads"}
            />
            <InstallButton compact />
            <div className="hidden md:block">
              <PrefsControls theme={theme} sound />
            </div>
            <NotificationBell userId={profile.id} initial={unread} href={notificationsHref} mutedUntil={profile.notifications_muted_until ?? null} />
          </div>
        </header>
        <main className="w-full px-4 py-5 md:px-8 md:py-8 2xl:px-10">{children}</main>
      </div>

      <CallReturnWatcher />
      <TableLabels />
      <BottomNav items={nav} profile={{ name: profile.full_name, role: ROLE_LABELS[profile.role] }} theme={theme} readOnly={readOnly} />
    </div>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight md:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-500">{subtitle}</p>}
      </div>
      {children && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{children}</div>}
    </div>
  );
}
