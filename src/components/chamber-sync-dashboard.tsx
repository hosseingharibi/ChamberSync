"use client";

import {
  Activity, Archive, ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown,
  ChevronRight, CircleAlert, Clock3, Code2, Computer, FileCheck2,
  FilePlus2, FileText, FolderSync, History, Layers3, LoaderCircle,
  PackageCheck, Pencil, Plus, RefreshCw, RotateCcw, Search, Settings2,
  ShieldCheck, Trash2, Upload, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { collectionReportDetails } from "@/lib/collection-report";

type SectionName = "configuration" | "mcp" | "providers" | "skills" | "agents" | "commands" | "settings" | "themes" | "sessions" | "plugins";
type Capability = { status: "supported" | "unsupported"; description: string };
type Device = { id: string; name: string; os: string; arch: string; createdAt: string };
type Resource = { section: SectionName; path: string; encoding: "utf8" | "base64"; content: string; size: number; sha256: string };
type Profile = {
  schemaVersion: number;
  metadata: {
    id: string; name: string; description: string; createdAt: string; updatedAt: string;
    profileVersion: number; sourceDevice: Device; compatibleOpenChamber: string;
  };
  resources: Resource[];
  collectionOutcomes?: Array<{ path: string; status: string; reason?: string }>;
  collectionTruncated?: boolean;
};
type ProfileSummary = { metadata: Profile["metadata"]; resourceCount: number; sectionCounts: Record<string, number> };
type ActivityRecord = { id: string; type: string; profileId: string; profileName: string; createdAt: string; detail: string; changeCount: number };
type Backup = { id: string; createdAt: string; reason: string; profileId: string; profileName: string; valid: boolean };
type PreviewItem = { id: string; section: SectionName; path: string; status: "added" | "conflict" | "unchanged" | "unsupported" };
type Preview = { items: PreviewItem[]; conflicts: PreviewItem[]; unsupported: PreviewItem[] };
type Overview = {
  appVersion: string; openChamberVersion: string; integrationDetected: boolean; device: Device;
  profiles: ProfileSummary[]; lastSync: string | null; pendingChanges: number; backupCount: number;
  recentActivity: ActivityRecord[]; capabilities: Record<string, Capability>;
};
type View = "overview" | "profiles" | "backups" | "devices" | "history" | "sessions" | "plugins";

const navigation: { id: View; label: string; icon: typeof Activity; group: "workspace" | "manage" | "unsupported" }[] = [
  { id: "overview", label: "Overview", icon: Layers3, group: "workspace" },
  { id: "profiles", label: "Profiles", icon: FileText, group: "workspace" },
  { id: "backups", label: "Backups", icon: Archive, group: "manage" },
  { id: "devices", label: "This device", icon: Computer, group: "manage" },
  { id: "history", label: "Activity", icon: History, group: "manage" },
  { id: "sessions", label: "Sessions", icon: Activity, group: "unsupported" },
  { id: "plugins", label: "Plugins", icon: Code2, group: "unsupported" },
];

const sectionLabels: Record<SectionName, string> = {
  configuration: "Configuration", mcp: "MCP servers", providers: "Providers & models",
  skills: "Skills", agents: "Agents", commands: "Commands", settings: "Preferences",
  themes: "Themes", sessions: "Sessions", plugins: "Plugins",
};

class ApiError extends Error {
  constructor(message: string, readonly responseBody: unknown) { super(message); }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let responseBody: unknown;
    try {
      responseBody = await response.json();
      if (typeof responseBody === "object" && responseBody !== null && "error" in responseBody && typeof responseBody.error === "string") message = responseBody.error;
    } catch { /* Use the HTTP status when the response is not JSON. */ }
    throw new ApiError(message, responseBody);
  }
  return response.json() as Promise<T>;
}

function formatDate(value: string | null | undefined, includeTime = false): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return new Intl.DateTimeFormat(undefined, includeTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" }).format(date);
}

function shortOS(os: string): string {
  if (os === "linux") return "Linux";
  if (os === "darwin") return "macOS";
  if (os === "win32") return "Windows";
  return os || "Unknown OS";
}

function IconButton({ label, onClick, children, disabled = false }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="icon-button">{children}</button>;
}

function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>{children}</section>;
}

function Notice({ kind = "info", children }: { kind?: "info" | "error" | "success"; children: ReactNode }) {
  return <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>{kind === "error" ? <CircleAlert size={16} /> : kind === "success" ? <Check size={16} /> : <ShieldCheck size={16} />}<span>{children}</span></div>;
}

function LoadingState({ label = "Loading…" }: { label?: string }) {
  return <div className="loading-state" role="status"><LoaderCircle size={18} className="spin" />{label}</div>;
}

function EmptyState({ icon: Icon, title, description, action }: { icon: typeof FileText; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={22} /></span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "green" | "amber" | "red" }) {
  return <span className={`badge badge-${tone}`}><span className="badge-dot" />{children}</span>;
}

function Overlay({ title, description, onClose, children }: { title: string; description?: string; onClose: () => void; children: ReactNode }) {
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])"))
        .filter((element) => !element.hidden && element.getAttribute("aria-hidden") !== "true");
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
      } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return <div className="overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabIndex={-1}>
      <header className="dialog-header"><div><h2 id="dialog-title">{title}</h2>{description && <p>{description}</p>}</div><IconButton label="Close dialog" onClick={onClose}><X size={18} /></IconButton></header>
      {children}
    </section>
  </div>;
}

export function ChamberSyncDashboard() {
  const [view, setView] = useState<View>("overview");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState("");
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [profilesError, setProfilesError] = useState("");
  const [backups, setBackups] = useState<Backup[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState("");
  const [history, setHistory] = useState<ActivityRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [device, setDevice] = useState<Device | null>(null);
  const [deviceError, setDeviceError] = useState("");
  const [selected, setSelected] = useState<Profile | null>(null);
  const [modal, setModal] = useState<"create" | "edit" | "import" | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [decisions, setDecisions] = useState<Record<string, "replace" | "keep">>({});
  const [selectedSections, setSelectedSections] = useState<SectionName[]>([]);
  const [allowExecutableConfiguration, setAllowExecutableConfiguration] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [deviceName, setDeviceName] = useState("");

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true); setOverviewError("");
    try { setOverview(await api<Overview>("/api/overview")); }
    catch (cause) { setOverviewError(cause instanceof Error ? cause.message : "Could not load the overview."); }
    finally { setOverviewLoading(false); }
  }, []);

  const loadProfiles = useCallback(async () => {
    setProfilesLoading(true); setProfilesError("");
    try { setProfiles(await api<Profile[]>("/api/profiles")); }
    catch (cause) { setProfilesError(cause instanceof Error ? cause.message : "Could not load profiles."); }
    finally { setProfilesLoading(false); }
  }, []);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true); setBackupsError("");
    try { setBackups(await api<Backup[]>("/api/backups")); }
    catch (cause) { setBackupsError(cause instanceof Error ? cause.message : "Could not load backups."); }
    finally { setBackupsLoading(false); }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true); setHistoryError("");
    try { setHistory(await api<ActivityRecord[]>("/api/history")); }
    catch (cause) { setHistoryError(cause instanceof Error ? cause.message : "Could not load activity."); }
    finally { setHistoryLoading(false); }
  }, []);

  const loadDevice = useCallback(async () => {
    setDeviceError("");
    try { const current = await api<Device>("/api/device"); setDevice(current); setDeviceName(current.name); }
    catch (cause) { setDeviceError(cause instanceof Error ? cause.message : "Could not load this device."); }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadOverview(), loadProfiles(), loadBackups(), loadHistory(), loadDevice()]);
  }, [loadBackups, loadDevice, loadHistory, loadOverview, loadProfiles]);

  useEffect(() => { void Promise.resolve().then(loadOverview); }, [loadOverview]);
  useEffect(() => {
    void Promise.resolve().then(() => {
      if (view === "profiles") void loadProfiles();
      if (view === "backups") { void loadBackups(); void loadProfiles(); }
      if (view === "history") void loadHistory();
      if (view === "devices") void loadDevice();
    });
  }, [view, loadBackups, loadDevice, loadHistory, loadProfiles]);

  const refreshProfile = useCallback(async (id: string) => {
    const profile = await api<Profile>(`/api/profiles/${encodeURIComponent(id)}`);
    setSelected(profile);
    return profile;
  }, []);

  const chooseView = (next: View) => {
    setView(next); setSelected(null); setError(""); setNotice(""); setPreview(null);
  };

  async function completeMutation(message: string) {
    setNotice(message); setError(""); setModal(null); setPreview(null);
    await refreshAll();
    if (selected) {
      try { await refreshProfile(selected.metadata.id); } catch { setSelected(null); }
    }
  }

  async function openPreview(profile: Profile) {
    setSelected(profile); setPreview(null); setPreviewLoading(true); setPreviewError(""); setDecisions({}); setAllowExecutableConfiguration(false);
    try {
      const result = await api<Preview>(`/api/profiles/${encodeURIComponent(profile.metadata.id)}/preview`);
      setPreview(result);
      const eligible = [...new Set(result.items.filter((item) => item.status !== "unsupported").map((item) => item.section))];
      setSelectedSections(eligible);
    } catch (cause) { setPreviewError(cause instanceof Error ? cause.message : "Could not build an import preview."); }
    finally { setPreviewLoading(false); }
  }

  async function syncProfile(profile: Profile) {
    setWorking(true); setError("");
    try {
      const result = await api<{ changes: unknown[]; unchanged: boolean }>(`/api/profiles/${encodeURIComponent(profile.metadata.id)}/sync`, { method: "POST" });
      await completeMutation(result.unchanged ? `“${profile.metadata.name}” is already up to date on this device.` : `Captured ${result.changes.length} local change${result.changes.length === 1 ? "" : "s"} in “${profile.metadata.name}”.`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not sync this profile.";
      const details = cause instanceof ApiError ? collectionReportDetails(cause.responseBody) : null;
      setError(`${message}${details ? ` ${details}` : ""}`);
    }
    finally { setWorking(false); }
  }

  async function deleteProfile(profile: Profile) {
    if (!window.confirm(`Delete “${profile.metadata.name}”? A safety backup will be kept.`)) return;
    setWorking(true); setError("");
    try {
      await api<{ deleted: boolean }>(`/api/profiles/${encodeURIComponent(profile.metadata.id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
      setSelected(null); await completeMutation(`“${profile.metadata.name}” was deleted. A safety backup was created.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete this profile."); }
    finally { setWorking(false); }
  }

  async function exportProfile(profile: Profile) {
    setWorking(true); setError("");
    try {
      const response = await fetch(`/api/profiles/${encodeURIComponent(profile.metadata.id)}/export`);
      if (!response.ok) throw new Error(`Export failed (${response.status}).`);
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = href; link.download = `${profile.metadata.name.replace(/[^a-zA-Z0-9-_]+/g, "-")}.csync`;
      document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(href);
      setNotice(`Exported “${profile.metadata.name}” as a .csync archive.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not export this profile."); }
    finally { setWorking(false); }
  }

  async function applyProfile(profile: Profile) {
    if (!preview) return;
    const requiresExecutableConsent = hasExecutableConfiguration(profile, selectedSections);
    const unresolved = preview.conflicts.filter((item) => selectedSections.includes(item.section) && !decisions[item.id]);
    if (unresolved.length) { setError(`Choose whether to replace or keep each of the ${unresolved.length} selected conflict${unresolved.length === 1 ? "" : "s"}.`); return; }
    if (requiresExecutableConsent && !allowExecutableConfiguration) { setError("Explicit consent is required before restoring configuration containing local MCP commands or plugins."); return; }
    setWorking(true); setError("");
    try {
      const result = await api<{ applied: number; skipped: number; backupId?: string; transactionBackupId?: string }>(`/api/profiles/${encodeURIComponent(profile.metadata.id)}/apply`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, sections: selectedSections, decisions, ...(requiresExecutableConsent ? { allowExecutableConfiguration: true } : {}) }),
      });
      setSelected(null); await completeMutation(`Restored ${result.applied} item${result.applied === 1 ? "" : "s"}; kept or skipped ${result.skipped}.${result.backupId ? " A pre-restore snapshot is available." : ""}${result.transactionBackupId ? ` Exact recovery record: ${result.transactionBackupId}.` : ""}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not restore this profile."); }
    finally { setWorking(false); }
  }

  async function restoreBackup(backup: Backup) {
    if (!backup.valid) { setError("This backup failed its integrity check and cannot be restored."); return; }
    if (!window.confirm(`Load the snapshot of “${backup.profileName}” from ${formatDate(backup.createdAt, true)}? It will open a review before any OpenChamber files are changed.`)) return;
    setWorking(true); setError("");
    try {
      const restored = await api<Profile>(`/api/backups/${encodeURIComponent(backup.id)}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
      await refreshAll();
      await openPreview(restored);
      setNotice(`Loaded the verified snapshot of “${backup.profileName}”. Review the differences before applying anything to OpenChamber.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not restore this backup."); }
    finally { setWorking(false); }
  }

  const filteredProfiles = useMemo(() => profiles.filter((profile) => `${profile.metadata.name} ${profile.metadata.description}`.toLowerCase().includes(query.toLowerCase())), [profiles, query]);
  const currentTitle = navigation.find((item) => item.id === view)?.label ?? "Overview";
  const group = (name: "workspace" | "manage" | "unsupported") => navigation.filter((item) => item.group === name);

  return <div className="app-shell">
    <aside className="sidebar" aria-label="Main navigation">
      <a className="brand" href="#overview" aria-label="ChamberSync overview" onClick={(event) => { event.preventDefault(); chooseView("overview"); }}>
        <span className="brand-mark"><FolderSync size={21} strokeWidth={2.1} /></span><span className="brand-copy"><strong>ChamberSync</strong><small>LOCAL CONFIG COMPANION</small></span>
      </a>
      <div className="side-label">WORKSPACE</div>
      <nav className="nav-group" aria-label="Workspace">{group("workspace").map((item) => <NavItem key={item.id} item={item} active={view === item.id} onClick={() => chooseView(item.id)} />)}</nav>
      <div className="side-label manage-label">MANAGE</div>
      <nav className="nav-group" aria-label="Manage">{group("manage").map((item) => <NavItem key={item.id} item={item} active={view === item.id} onClick={() => chooseView(item.id)} />)}</nav>
      <div className="side-label unsupported-label">NOT PORTABLE YET</div>
        <nav className="nav-group" aria-label="Unsupported capabilities">{group("unsupported").map((item) => <NavItem key={item.id} item={item} active={view === item.id} unsupported onClick={() => chooseView(item.id)} />)}</nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-foot"><span className="local-indicator" /><div><strong>Local-only storage</strong><small>Your profiles stay on this device</small></div></div>
    </aside>

    <div className="main-frame">
      <header className="topbar">
        <div className="breadcrumbs"><span>ChamberSync</span><ChevronRight size={15} /><strong>{currentTitle}</strong></div>
        <div className="topbar-actions"><span className="connection-status"><span />Loopback protected</span><button type="button" className="top-device" onClick={() => chooseView("devices")}><span className="device-avatar"><Computer size={16} /></span><span>{overview?.device.name ?? "This device"}</span><ChevronDown size={14} /></button></div>
      </header>
      <main className="content">
        {(error || notice) && <div className="global-messages">{error && <Notice kind="error">{error}</Notice>}{notice && <Notice kind="success">{notice}<button type="button" className="dismiss" aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={14} /></button></Notice>}</div>}
        {view === "overview" && <OverviewView overview={overview} loading={overviewLoading} error={overviewError} reload={loadOverview} navigate={chooseView} onNew={() => setModal("create")} onProfile={(profile) => { void refreshProfile(profile.metadata.id).then(setSelected).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not open profile.")); }} />}
        {view === "profiles" && <section>
          <PageHeading eyebrow="PORTABLE CONFIGURATION" title="Profiles" subtitle="Capture and move the OpenChamber setup that makes your workspace yours." actions={<><button type="button" className="button button-secondary" onClick={() => setModal("import")}><ArrowDownToLine size={16} />Import .csync</button><button type="button" className="button button-primary" onClick={() => setModal("create")}><Plus size={16} />New profile</button></>} />
          <div className="toolbar"><label className="search-box"><Search size={16} /><span className="sr-only">Search profiles</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search profiles…" /></label><button type="button" className="button button-quiet" onClick={() => { void loadProfiles(); void loadOverview(); }} aria-label="Refresh profiles"><RefreshCw size={15} />Refresh</button></div>
          {profilesLoading ? <LoadingState label="Loading profiles…" /> : profilesError ? <ErrorPanel message={profilesError} retry={loadProfiles} /> : filteredProfiles.length === 0 ? <EmptyState icon={FilePlus2} title={query ? "No matching profiles" : "Your first profile starts here"} description={query ? "Try another name or clear your search." : "A profile snapshots the portable parts of your OpenChamber setup from this device."} action={!query && <button type="button" className="button button-primary" onClick={() => setModal("create")}><Plus size={16} />Create a profile</button>} /> : <div className="profile-list">{filteredProfiles.map((profile) => <ProfileCard key={profile.metadata.id} profile={profile} onOpen={() => { void refreshProfile(profile.metadata.id).then(setSelected).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not open profile.")); }} onSync={() => void syncProfile(profile)} busy={working} />)}</div>}
        </section>}
        {view === "backups" && <BackupsView backups={backups} profiles={profiles} loading={backupsLoading} error={backupsError} working={working} onReload={loadBackups} onCreate={async (id) => {
          setWorking(true); setError("");
          try { const backup = await api<Backup>("/api/backups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profileId: id }) }); await completeMutation(`Backup created for “${backup.profileName}”.`); }
          catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create backup."); }
          finally { setWorking(false); }
        }} onRestore={(backup) => void restoreBackup(backup)} />}
        {view === "devices" && <DeviceView device={device ?? overview?.device ?? null} name={deviceName} setName={setDeviceName} error={deviceError} onSave={async (event) => {
          event.preventDefault(); setWorking(true); setDeviceError("");
          try { const updated = await api<Device>("/api/device", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: deviceName }) }); setDevice(updated); setDeviceName(updated.name); await loadOverview(); setNotice("Device name updated."); }
          catch (cause) { setDeviceError(cause instanceof Error ? cause.message : "Could not update the device name."); }
          finally { setWorking(false); }
        }} working={working} />}
        {view === "history" && <HistoryView records={history} loading={historyLoading} error={historyError} reload={loadHistory} />}
        {(view === "sessions" || view === "plugins") && <UnsupportedView view={view} capability={overview?.capabilities[view]} />}
      </main>
    </div>

    {selected && modal === null && <Overlay title={selected.metadata.name} description={selected.metadata.description || "Profile details and restore controls"} onClose={() => { setSelected(null); setPreview(null); }}>
      {preview ? <PreviewPanel profile={selected} preview={preview} selectedSections={selectedSections} setSelectedSections={setSelectedSections} decisions={decisions} setDecisions={setDecisions} allowExecutableConfiguration={allowExecutableConfiguration} setAllowExecutableConfiguration={setAllowExecutableConfiguration} onBack={() => setPreview(null)} onApply={() => void applyProfile(selected)} working={working} /> : <>
        <div className="dialog-body">
          {error && <Notice kind="error">{error}</Notice>}
          <div className="profile-meta-grid"><MetaItem label="Profile version" value={`v${selected.metadata.profileVersion}`} /><MetaItem label="Resources" value={String(selected.resources.length)} /><MetaItem label="Last updated" value={formatDate(selected.metadata.updatedAt)} /><MetaItem label="Source device" value={selected.metadata.sourceDevice.name} /></div>
          <div className="section-counts">{Object.entries(selected.resources.reduce<Record<string, number>>((counts, resource) => { counts[resource.section] = (counts[resource.section] ?? 0) + 1; return counts; }, {})).map(([section, count]) => <span key={section} className="count-pill">{sectionLabels[section as SectionName] ?? section}<strong>{count}</strong></span>)}</div>
          <h3 className="list-heading">Included resources</h3>
          {selected.resources.length === 0 ? <p className="muted-text">No portable resources were found when this profile was created.</p> : <ul className="resource-list">{selected.resources.map((resource) => <li key={`${resource.section}:${resource.path}`}><span className="resource-type">{sectionLabels[resource.section]}</span><code>{resource.path}</code><span className="resource-size">{formatBytes(resource.size)}</span></li>)}</ul>}
          <p className="privacy-note"><ShieldCheck size={15} />Recognized credential fields and common key patterns are filtered. Review profile contents before sharing.</p>
          {previewLoading && <LoadingState label="Checking this device for changes…" />}{previewError && <Notice kind="error">{previewError}</Notice>}
        </div>
        <div className="dialog-footer profile-actions"><div className="button-row"><button type="button" className="button button-secondary" disabled={working} onClick={() => { setModal("edit"); }}><Pencil size={15} />Edit</button><button type="button" className="button button-secondary" disabled={working} onClick={() => void exportProfile(selected)}><ArrowUpFromLine size={15} />Export</button><button type="button" className="button button-secondary" disabled={working} onClick={() => void syncProfile(selected)}><RefreshCw size={15} />Sync</button></div><div className="button-row"><button type="button" className="button button-danger-quiet" disabled={working} onClick={() => void deleteProfile(selected)}><Trash2 size={15} />Delete</button><button type="button" className="button button-primary" disabled={working || previewLoading} onClick={() => void openPreview(selected)}><ArrowDownToLine size={15} />Restore to device</button></div></div>
      </>}
    </Overlay>}

    {modal === "create" && <ProfileForm mode="create" operationError={error} onClose={() => setModal(null)} onSubmit={async (values) => {
      setWorking(true); setError("");
      try {
        const create = (allowPartial: boolean) => api<Profile>("/api/profiles", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...values, ...(allowPartial ? { allowPartial: true } : {}) }),
        });
        let profile: Profile;
        try { profile = await create(false); } catch (cause) {
          if (!(cause instanceof ApiError) || typeof cause.responseBody !== "object" || cause.responseBody === null || !("collection" in cause.responseBody) || !Array.isArray(cause.responseBody.collection)) throw cause;
          const outcomes = cause.responseBody.collection as Array<{ path: string; status: string; reason?: string }>;
          const report = outcomes.slice(0, 20).map((item) => `${item.status}: ${item.path}${item.reason ? ` — ${item.reason}` : ""}`).join("\n");
          const more = outcomes.length > 20 ? `\n…and ${outcomes.length - 20} more.` : "";
          if (!window.confirm(`${cause.message}\n\n${report}${more}\n\nCreate a partial profile containing only successfully collected resources?`)) return;
          profile = await create(true);
        }
        const incomplete = profile.collectionOutcomes?.filter((item) => !["collected", "skipped"].includes(item.status)).length ?? 0;
        const truncation = profile.collectionTruncated ? " The 10,000-item collection report limit was reached." : "";
        await completeMutation(`Profile “${profile.metadata.name}” created with ${profile.resources.length} resources.${incomplete ? ` ${incomplete} resources were excluded or failed collection after your confirmation.` : ""}${truncation}`);
        setSelected(profile);
      }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create profile."); }
      finally { setWorking(false); }
    }} working={working} />}
    {modal === "edit" && selected && <ProfileForm mode="edit" profile={selected} operationError={error} onClose={() => setModal(null)} onSubmit={async (values) => {
      setWorking(true); setError("");
      try { const profile = await api<Profile>(`/api/profiles/${encodeURIComponent(selected.metadata.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) }); setModal(null); setSelected(profile); await refreshAll(); setNotice("Profile details saved."); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update profile."); }
      finally { setWorking(false); }
    }} working={working} />}
    {modal === "import" && <ImportForm operationError={error} onClose={() => setModal(null)} onSubmit={async (file) => {
      setWorking(true); setError("");
      try { const profile = await api<Profile>("/api/profiles/import", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: await file.arrayBuffer() }); await completeMutation(`Imported “${profile.metadata.name}” with ${profile.resources.length} resources.`); setSelected(profile); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Could not import this archive."); }
      finally { setWorking(false); }
    }} working={working} />}
  </div>;
}

function NavItem({ item, active, onClick, unsupported = false }: { item: { id: View; label: string; icon: typeof Activity }; active: boolean; onClick: () => void; unsupported?: boolean }) {
  const Icon = item.icon;
  return <button type="button" onClick={onClick} className={`nav-item${active ? " nav-active" : ""}${unsupported ? " nav-unsupported" : ""}`} aria-label={item.label} aria-current={active ? "page" : undefined}>
    <Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>{unsupported ? <span className="soon-mark">Info</span> : item.id === "profiles" && <ChevronRight size={14} className="nav-chevron" />}
  </button>;
}

function PageHeading({ eyebrow, title, subtitle, actions }: { eyebrow: string; title: string; subtitle: string; actions?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}

function ErrorPanel({ message, retry }: { message: string; retry: () => void }) {
  return <div className="error-panel"><CircleAlert size={18} /><div><strong>We couldn’t load this view</strong><p>{message}</p><button type="button" className="text-button" onClick={() => void retry()}>Try again</button></div></div>;
}

function OverviewView({ overview, loading, error, reload, navigate, onNew, onProfile }: { overview: Overview | null; loading: boolean; error: string; reload: () => void; navigate: (view: View) => void; onNew: () => void; onProfile: (profile: ProfileSummary) => void }) {
  if (loading && !overview) return <><PageHeading eyebrow="YOUR CONFIGURATION, IN SYNC" title="Overview" subtitle="A clear view of your portable OpenChamber setup." /><LoadingState label="Loading your local workspace…" /></>;
  if (error && !overview) return <><PageHeading eyebrow="YOUR CONFIGURATION, IN SYNC" title="Overview" subtitle="A clear view of your portable OpenChamber setup." /><ErrorPanel message={error} retry={reload} /></>;
  if (!overview) return null;
  const supported = Object.entries(overview.capabilities).filter(([, value]) => value.status === "supported");
  const unsupported = Object.entries(overview.capabilities).filter(([, value]) => value.status === "unsupported");
  const profileCount = overview.profiles.length;
  return <>
    <PageHeading eyebrow="YOUR CONFIGURATION, IN SYNC" title="Overview" subtitle="A clear view of your portable OpenChamber setup." actions={<button type="button" className="button button-primary" onClick={onNew}><Plus size={16} />New profile</button>} />
    {!overview.integrationDetected && <Notice kind="info">OpenCode or OpenChamber configuration wasn’t detected in the expected local folders. You can still import an existing .csync profile.</Notice>}
    <div className="metrics-grid">
      <MetricCard icon={FileCheck2} label="Profiles" value={String(profileCount).padStart(2, "0")} detail={profileCount === 1 ? "ready to restore" : "ready to restore"} accent="green" onClick={() => navigate("profiles")} />
      <MetricCard icon={RefreshCw} label="Pending changes" value={String(overview.pendingChanges).padStart(2, "0")} detail={overview.pendingChanges === 0 ? "no differences in local captures" : "review recommended"} accent="amber" onClick={() => navigate("profiles")} />
      <MetricCard icon={Archive} label="Safe points" value={String(overview.backupCount).padStart(2, "0")} detail="local backups" accent="slate" onClick={() => navigate("backups")} />
    </div>
    <div className="overview-grid">
      <Panel className="overview-profiles">
        <div className="panel-heading"><div><h2>Profiles</h2><p>Your portable setups</p></div><button type="button" className="text-button" onClick={() => navigate("profiles")}>View all <ChevronRight size={14} /></button></div>
        {overview.profiles.length === 0 ? <EmptyState icon={Layers3} title="No profiles yet" description="Capture a portable snapshot of this device’s configuration to get started." action={<button type="button" className="button button-secondary" onClick={onNew}><Plus size={15} />Create first profile</button>} /> : <div className="overview-profile-list">{overview.profiles.slice(0, 4).map((profile) => <button type="button" className="overview-profile-row" key={profile.metadata.id} onClick={() => onProfile(profile)}>
          <span className="profile-glyph"><Layers3 size={16} /></span><span className="overview-profile-info"><strong>{profile.metadata.name}</strong><small>{profile.resourceCount} resources · Updated {formatDate(profile.metadata.updatedAt)}</small></span><span className="mini-sections">{Object.entries(profile.sectionCounts).slice(0, 3).map(([section, count]) => <span key={section} title={sectionLabels[section as SectionName] ?? section}>{count} {sectionLabels[section as SectionName]?.split(" ")[0] ?? section}</span>)}</span><ChevronRight size={16} className="row-chevron" />
        </button>)}</div>}
      </Panel>
      <Panel className="device-panel">
        <div className="panel-heading"><div><h2>Current device</h2><p>OpenChamber integration</p></div><span className="device-icon"><Computer size={18} /></span></div>
        <div className="device-card"><div className="device-card-top"><span className="device-avatar large"><Computer size={19} /></span><Badge tone={overview.integrationDetected ? "green" : "amber"}>{overview.integrationDetected ? "Detected" : "Not detected"}</Badge></div><h3>{overview.device.name}</h3><p>{shortOS(overview.device.os)} <span>·</span> {overview.device.arch}</p></div>
        <div className="device-detail-row"><span>OpenChamber version</span><strong>{overview.openChamberVersion}</strong></div><div className="device-detail-row"><span>Last profile sync</span><strong>{formatDate(overview.lastSync)}</strong></div>
        <button type="button" className="button button-quiet full-button" onClick={() => navigate("devices")}>Manage device <ChevronRight size={14} /></button>
      </Panel>
      <Panel className="capability-panel">
        <div className="panel-heading"><div><h2>What can travel?</h2><p>Portable data at a glance</p></div><PackageCheck size={18} className="heading-icon green-icon" /></div>
        <div className="capability-summary"><span className="capability-visual"><span>{supported.length}</span><small>supported</small></span><span className="capability-copy"><strong>Built for the essentials</strong><small>Recognized credential fields are filtered from portable snapshots.</small></span></div>
        <div className="capability-tags">{supported.map(([name]) => <span key={name} className="cap-tag"><Check size={12} />{name === "providers" ? "Providers" : name === "configuration" ? "Config" : sectionLabels[name as SectionName] ?? name}</span>)}</div>
        <p className="capability-note">MCP and provider settings travel inside OpenCode configuration files; they aren’t selectable as separate sections.</p>
        {unsupported.length > 0 && <div className="unsupported-callout"><CircleAlert size={15} /><p><strong>Some data stays local</strong><span>{unsupported.map(([name]) => name).join(" and ")} aren’t portable yet.</span></p><button type="button" className="text-button" onClick={() => navigate("sessions")}>Why? <ChevronRight size={13} /></button></div>}
      </Panel>
      <Panel className="activity-panel">
        <div className="panel-heading"><div><h2>Recent activity</h2><p>Changes on this device</p></div><button type="button" className="text-button" onClick={() => navigate("history")}>Full history <ChevronRight size={14} /></button></div>
        {overview.recentActivity.length === 0 ? <EmptyState icon={Clock3} title="A fresh start" description="Profile and backup events will appear here as you work." /> : <ActivityList records={overview.recentActivity.slice(0, 4)} />}
      </Panel>
    </div>
    <footer className="version-footer"><span>ChamberSync v{overview.appVersion}</span><span className="footer-dot" /> <span>Data stays on this device</span><button type="button" onClick={() => navigate("plugins")}>Capability notes <ChevronRight size={12} /></button></footer>
  </>;
}

function MetricCard({ icon: Icon, label, value, detail, accent, onClick }: { icon: typeof Activity; label: string; value: string; detail: string; accent: "green" | "amber" | "slate"; onClick: () => void }) {
  return <button type="button" className={`metric-card metric-${accent}`} onClick={onClick}><span className="metric-icon"><Icon size={17} /></span><span className="metric-label">{label}</span><strong>{value}</strong><span className="metric-detail">{detail}</span><ChevronRight size={15} className="metric-chevron" /></button>;
}

function ProfileCard({ profile, onOpen, onSync, busy }: { profile: Profile; onOpen: () => void; onSync: () => void; busy: boolean }) {
  const counts = Object.entries(profile.resources.reduce<Record<string, number>>((output, item) => { output[item.section] = (output[item.section] ?? 0) + 1; return output; }, {}));
  return <article className="profile-card"><button type="button" className="profile-card-main" onClick={onOpen}><span className="profile-glyph large"><Layers3 size={18} /></span><span className="profile-card-copy"><strong>{profile.metadata.name}</strong><span>{profile.metadata.description || "No description added."}</span><small>Updated {formatDate(profile.metadata.updatedAt)} <i /> Version {profile.metadata.profileVersion}</small></span><ChevronRight size={17} className="row-chevron" /></button><div className="profile-card-bottom"><span className="count-pills">{counts.slice(0, 4).map(([section, count]) => <span key={section}>{sectionLabels[section as SectionName] ?? section}<b>{count}</b></span>)}{counts.length === 0 && <span>No portable resources</span>}</span><span className="card-actions"><span className="resource-total">{profile.resources.length} items</span><button type="button" className="button button-quiet" disabled={busy} onClick={onSync}><RefreshCw size={14} />Sync now</button></span></div></article>;
}

function BackupsView({ backups, profiles, loading, error, working, onReload, onCreate, onRestore }: { backups: Backup[]; profiles: Profile[]; loading: boolean; error: string; working: boolean; onReload: () => void; onCreate: (id: string) => Promise<void>; onRestore: (backup: Backup) => void }) {
  const [profileId, setProfileId] = useState("");
   return <section><PageHeading eyebrow="RECOVERY & SAFETY" title="Backups" subtitle="Verified local snapshots preserve earlier profile versions for review and recovery." actions={<button type="button" className="button button-secondary" onClick={onReload}><RefreshCw size={15} />Refresh</button>} />
     <Notice>Snapshots preserve profile versions with integrity checks. Loading a snapshot returns it to the profile library; applying it to OpenChamber remains a separate reviewed step.</Notice>
    <Panel className="backup-create-panel"><span className="backup-create-icon"><Archive size={19} /></span><div className="backup-create-copy"><strong>Create a manual backup</strong><span>Save the current version of a profile before making changes.</span></div><label className="select-wrap"><span className="sr-only">Choose profile for backup</span><select value={profileId} onChange={(event) => setProfileId(event.target.value)}><option value="">Select a profile</option>{profiles.map((profile) => <option value={profile.metadata.id} key={profile.metadata.id}>{profile.metadata.name}</option>)}</select><ChevronDown size={14} /></label><button type="button" className="button button-primary" disabled={!profileId || working} onClick={() => void onCreate(profileId)}><Plus size={15} />Create backup</button></Panel>
          {loading ? <LoadingState label="Loading backups…" /> : error ? <ErrorPanel message={error} retry={onReload} /> : backups.length === 0 ? <EmptyState icon={Archive} title="No backups stored yet" description="Automatic snapshots are preserved before profile edits, deletion, and device restores. You can also create one manually above." /> : <Panel className="table-panel"><div className="panel-heading"><div><h2>Backup history</h2><p>{backups.length} local snapshot{backups.length === 1 ? "" : "s"}</p></div><span className="table-subtitle">Newest first</span></div><div className="table-wrap"><table><thead><tr><th scope="col">Profile</th><th scope="col">Created</th><th scope="col">Reason</th><th scope="col">Integrity</th><th scope="col" aria-label="Actions"></th></tr></thead><tbody>{backups.map((backup) => <tr key={backup.id}><td><strong className="table-profile">{backup.profileName || "Unknown profile"}</strong></td><td>{formatDate(backup.createdAt, true)}</td><td>{backup.reason}</td><td><Badge tone={backup.valid ? "green" : "red"}>{backup.valid ? "Verified" : "Invalid"}</Badge></td><td><button type="button" className="button button-quiet" disabled={!backup.valid || working} onClick={() => onRestore(backup)}><RotateCcw size={14} />Review restore</button></td></tr>)}</tbody></table></div></Panel>}
  </section>;
}

function DeviceView({ device, name, setName, error, onSave, working }: { device: Device | null; name: string; setName: (name: string) => void; error: string; onSave: (event: FormEvent<HTMLFormElement>) => void; working: boolean }) {
  if (!device) return <><PageHeading eyebrow="LOCAL IDENTITY" title="This device" subtitle="A device label helps identify where a profile was captured." /><LoadingState /></>;
  return <section><PageHeading eyebrow="LOCAL IDENTITY" title="This device" subtitle="A device label helps identify where a profile was captured." />{error && <Notice kind="error">{error}</Notice>}
    <div className="device-page-grid"><Panel className="device-identity-panel"><div className="device-identity-head"><span className="device-avatar jumbo"><Computer size={26} /></span><div><Badge tone="green">This device</Badge><h2>{device.name}</h2><p>{shortOS(device.os)} <span>·</span> {device.arch}</p></div></div><div className="device-facts"><MetaItem label="Device ID" value={device.id} /><MetaItem label="First registered" value={formatDate(device.createdAt)} /></div><form className="device-name-form" onSubmit={onSave}><label htmlFor="device-name">Device name</label><div className="input-action"><input id="device-name" value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} /><button type="submit" className="button button-primary" disabled={working || !name.trim()}>Save name</button></div><small>Use up to 80 characters. This label is stored locally.</small></form></Panel>
      <Panel className="device-scope-panel"><div className="panel-heading"><div><h2>Local by design</h2><p>How ChamberSync handles this device</p></div><ShieldCheck size={18} className="green-icon" /></div><ul className="scope-list"><li><span><Check size={14} /></span><div><strong>Loopback only</strong><small>API requests accept loopback hosts and same-origin browser requests.</small></div></li><li><span><Check size={14} /></span><div><strong>Private profile store</strong><small>Profiles and backups live in ChamberSync’s local app data directory.</small></div></li><li><span><Check size={14} /></span><div><strong>Known values filtered</strong><small>Recognized credential fields and common private-key patterns are removed; inspect profiles before sharing.</small></div></li></ul></Panel></div>
  </section>;
}

function HistoryView({ records, loading, error, reload }: { records: ActivityRecord[]; loading: boolean; error: string; reload: () => void }) {
  return <section><PageHeading eyebrow="AUDIT TRAIL" title="Activity" subtitle="A local record of profile, restore, and backup events." actions={<button type="button" className="button button-secondary" onClick={reload}><RefreshCw size={15} />Refresh</button>} />{loading ? <LoadingState label="Loading activity…" /> : error ? <ErrorPanel message={error} retry={reload} /> : records.length === 0 ? <EmptyState icon={History} title="No activity yet" description="Actions taken in ChamberSync will appear here with timestamps and change counts." /> : <Panel className="history-panel"><ActivityList records={records} detailed /></Panel>}</section>;
}

function ActivityList({ records, detailed = false }: { records: ActivityRecord[]; detailed?: boolean }) {
  return <div className={`activity-list${detailed ? " activity-detailed" : ""}`}>{records.map((record) => <div className="activity-row" key={record.id}><span className={`activity-symbol activity-symbol-${record.type}`}><ActivityIcon type={record.type} /></span><span className="activity-line" aria-hidden="true" /> <div className="activity-copy"><strong>{activityTitle(record.type)}</strong><span>{record.detail}</span><small>{record.profileName}{record.changeCount > 0 && <><i />{record.changeCount} change{record.changeCount === 1 ? "" : "s"}</>}</small></div><time dateTime={record.createdAt}>{formatDate(record.createdAt, true)}</time></div>)}</div>;
}

function ActivityIcon({ type }: { type: string }) {
  if (type.includes("backup")) return <Archive size={15} />;
  if (type.includes("sync")) return <RefreshCw size={15} />;
  if (type.includes("applied")) return <ArrowDownToLine size={15} />;
  if (type.includes("deleted")) return <Trash2 size={15} />;
  if (type.includes("created")) return <Plus size={15} />;
  return <Pencil size={15} />;
}

function activityTitle(type: string): string {
  const titles: Record<string, string> = { "profile-created": "Profile created", "profile-updated": "Profile updated", "profile-imported": "Profile imported", "profile-applied": "Profile restored", "profile-deleted": "Profile deleted", "backup-created": "Backup created", "profile-synced": "Profile synced" };
  return titles[type] ?? "Workspace activity";
}

function UnsupportedView({ view, capability }: { view: "sessions" | "plugins"; capability?: Capability }) {
  const sessions = view === "sessions";
  return <section><PageHeading eyebrow="CAPABILITY STATUS" title={sessions ? "Sessions" : "Plugins"} subtitle={sessions ? "Conversation state is intentionally outside portable profiles." : "Plugin setup requires manual review on each device."} />
    <div className="unsupported-hero"><span className="unsupported-icon">{sessions ? <Activity size={23} /> : <Code2 size={23} />}</span><Badge tone="amber">Not supported</Badge><h2>{sessions ? "Sessions aren’t portable yet" : "Plugins aren’t installed automatically"}</h2><p>{capability?.description ?? (sessions ? "The session schema is undocumented, so ChamberSync will not copy chat or session state." : "Plugin sources may execute code and need explicit installation. ChamberSync does not install them during profile restore.")}</p><div className="unsupported-reason"><ShieldCheck size={16} /><span>{sessions ? "OpenChamber’s session schema is not documented well enough for safe cross-version migration." : "Portable profiles never auto-install executable plugin sources; review and add plugins directly on each device."}</span></div></div>
    <Panel className="supported-substitute"><span className="supported-icon"><Settings2 size={18} /></span><div><strong>Portable alternatives are available</strong><p>Profiles can include configuration, MCP settings, providers, skills, agents, commands, preferences, and themes where supported.</p></div><FileCheck2 size={17} className="green-icon" /></Panel>
  </section>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasCommand(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasCommand);
  if (!isObject(value)) return false;
  return Object.entries(value).some(([key, child]) => {
    if (key.toLowerCase() === "command") return typeof child === "string" ? child.trim().length > 0 : Array.isArray(child) && child.length > 0;
    return hasCommand(child);
  });
}

function hasPluginEntries(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value)) return Object.keys(value).length > 0;
  return typeof value === "string" && value.trim().length > 0;
}

function hasExecutableConfigEntries(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasExecutableConfigEntries);
  if (!isObject(value)) return false;
  return Object.entries(value).some(([key, child]) => {
    const normalized = key.toLowerCase().replace(/[-_]/g, "");
    if ((normalized === "mcp" || normalized === "mcpservers") && hasCommand(child)) return true;
    if ((normalized === "plugin" || normalized === "plugins") && hasPluginEntries(child)) return true;
    return hasExecutableConfigEntries(child);
  });
}

function hasExecutableConfiguration(profile: Profile, selectedSections: SectionName[]): boolean {
  return profile.resources.some((resource) => {
    if (!selectedSections.includes(resource.section)) return false;
    if (resource.section === "plugins") return true;
    if (resource.section === "mcp") {
      try { const config: unknown = JSON.parse(resource.content); return hasCommand(config); }
      catch { return true; }
    }
    if (resource.section !== "configuration" || !resource.path.toLowerCase().endsWith(".json")) return false;
    try { const config: unknown = JSON.parse(resource.content); return hasExecutableConfigEntries(config); }
    catch { return false; }
  });
}

function ProfileForm({ mode, profile, operationError, onClose, onSubmit, working }: { mode: "create" | "edit"; profile?: Profile; operationError: string; onClose: () => void; onSubmit: (values: { name: string; description: string }) => Promise<void>; working: boolean }) {
  const [name, setName] = useState(profile?.metadata.name ?? "");
  const [description, setDescription] = useState(profile?.metadata.description ?? "");
  return <Overlay title={mode === "create" ? "Create profile" : "Edit profile"} description={mode === "create" ? "Capture a snapshot of this device’s portable OpenChamber configuration." : "Update the name and description for this profile."} onClose={onClose}>
    <form id="profile-form" className="dialog-body form-body" onSubmit={(event) => { event.preventDefault(); void onSubmit({ name, description }); }}>{operationError && <Notice kind="error">{operationError}</Notice>}<label className="field-label" htmlFor="profile-name">Profile name <span>Required</span></label><input className="text-input" id="profile-name" value={name} autoFocus maxLength={120} required placeholder="e.g. Studio setup" onChange={(event) => setName(event.target.value)} /><label className="field-label" htmlFor="profile-description">Description <span>Optional</span></label><textarea className="text-input textarea" id="profile-description" value={description} maxLength={1000} rows={4} placeholder="What is this profile for?" onChange={(event) => setDescription(event.target.value)} />{mode === "create" && <Notice>Recognized credential fields and common key patterns are filtered. Review the profile before sharing. This creates a local profile; it does not change OpenChamber configuration.</Notice>}</form>
    <div className="dialog-footer"><button type="button" className="button button-secondary" onClick={onClose} disabled={working}>Cancel</button><button type="submit" form="profile-form" className="button button-primary" disabled={working || !name.trim()}>{working && <LoaderCircle className="spin" size={15} />}{mode === "create" ? <><Plus size={15} />Create profile</> : <><Check size={15} />Save changes</>}</button></div>
  </Overlay>;
}

function ImportForm({ operationError, onClose, onSubmit, working }: { operationError: string; onClose: () => void; onSubmit: (file: File) => Promise<void>; working: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  return <Overlay title="Import profile" description="Choose a .csync archive to add it to this device." onClose={onClose}>
    <div className="dialog-body form-body">{operationError && <Notice kind="error">{operationError}</Notice>}<label className="field-label" htmlFor="profile-file">Profile archive</label><label className="upload-box" htmlFor="profile-file"><Upload size={19} /><strong>{file ? file.name : "Choose a .csync file"}</strong><span>{file ? formatBytes(file.size) : "The archive is validated before it is added."}</span><input id="profile-file" type="file" accept=".csync,application/octet-stream" onChange={(event) => { const next = event.target.files?.[0] ?? null; setFile(next); setFileError(next && !next.name.toLowerCase().endsWith(".csync") ? "Choose a file with the .csync extension." : ""); }} /></label>{fileError && <Notice kind="error">{fileError}</Notice>}<Notice>Importing adds a profile to ChamberSync. OpenChamber files are not changed until you review and confirm a restore.</Notice></div>
    <div className="dialog-footer"><button type="button" className="button button-secondary" onClick={onClose} disabled={working}>Cancel</button><button type="button" className="button button-primary" disabled={!file || !!fileError || working} onClick={() => { if (file) void onSubmit(file); }}>{working && <LoaderCircle className="spin" size={15} />}<ArrowDownToLine size={15} />Import profile</button></div>
  </Overlay>;
}

function PreviewPanel({ profile, preview, selectedSections, setSelectedSections, decisions, setDecisions, allowExecutableConfiguration, setAllowExecutableConfiguration, onBack, onApply, working }: { profile: Profile; preview: Preview; selectedSections: SectionName[]; setSelectedSections: (sections: SectionName[]) => void; decisions: Record<string, "replace" | "keep">; setDecisions: (decisions: Record<string, "replace" | "keep">) => void; allowExecutableConfiguration: boolean; setAllowExecutableConfiguration: (allowed: boolean) => void; onBack: () => void; onApply: () => void; working: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  const supportedSections = [...new Set(preview.items.filter((item) => item.status !== "unsupported").map((item) => item.section))];
  const grouped = supportedSections.map((section) => ({ section, items: preview.items.filter((item) => item.section === section) }));
  const selectedConflicts = preview.conflicts.filter((item) => selectedSections.includes(item.section));
  const unresolved = selectedConflicts.filter((item) => !decisions[item.id]).length;
  const requiresExecutableConsent = hasExecutableConfiguration(profile, selectedSections);
  const toggleSection = (section: SectionName, checked: boolean) => {
    setSelectedSections(checked ? [...selectedSections, section] : selectedSections.filter((item) => item !== section));
    setAllowExecutableConfiguration(false);
  };
  return <>
    <div className="dialog-body preview-body"><button type="button" className="text-button back-link" onClick={onBack}><ChevronRight size={14} className="back-arrow" />Profile details</button><div className="preview-intro"><span className="preview-icon"><ArrowDownToLine size={19} /></span><div><h3>Review before restoring</h3><p>Choose the sections to apply. Existing values are never replaced without your decision.</p></div></div>
      <div className="preview-summary"><span><strong>{preview.items.filter((item) => item.status === "added").length}</strong> new</span><span><strong>{preview.conflicts.length}</strong> conflicts</span><span><strong>{preview.items.filter((item) => item.status === "unchanged").length}</strong> unchanged</span><span><strong>{preview.unsupported.length}</strong> unsupported</span></div>
      {preview.items.length === 0 ? <EmptyState icon={FileCheck2} title="Nothing to restore" description="This profile has no resources to apply." /> : <div className="preview-sections">{grouped.map(({ section, items }) => <section className="preview-section" key={section}><label className="section-check"><input type="checkbox" checked={selectedSections.includes(section)} onChange={(event) => toggleSection(section, event.target.checked)} /><span className="custom-check"><Check size={12} /></span><span><strong>{sectionLabels[section]}</strong><small>{items.length} item{items.length === 1 ? "" : "s"}</small></span><ChevronDown size={15} /></label>{selectedSections.includes(section) && <ul className="preview-items">{items.map((item) => <li key={item.id} className="preview-item"><div className="preview-item-meta"><StatusLabel status={item.status} /><code>{item.path}</code></div>{item.status === "conflict" && <fieldset className="conflict-decisions"><legend className="sr-only">Choose what to do with {item.path}</legend><label><input type="radio" name={`decision-${item.id}`} checked={decisions[item.id] === "replace"} onChange={() => setDecisions({ ...decisions, [item.id]: "replace" })} /><span>Replace existing</span></label><label><input type="radio" name={`decision-${item.id}`} checked={decisions[item.id] === "keep"} onChange={() => setDecisions({ ...decisions, [item.id]: "keep" })} /><span>Keep on device</span></label></fieldset>}</li>)}</ul>}</section>)}</div>}
      {preview.unsupported.length > 0 && <div className="preview-warning"><CircleAlert size={16} /><div><strong>{preview.unsupported.length} item{preview.unsupported.length === 1 ? " is" : "s are"} not restorable</strong><p>These resources are outside the safe restore scope. Their files will not be written to this device.</p><ul>{preview.unsupported.map((item) => <li key={item.id}><code>{item.path}</code></li>)}</ul></div></div>}
      {requiresExecutableConsent && <div className="executable-consent"><div className="executable-warning"><CircleAlert size={18} /><div><strong>Configuration may run local code</strong><p>This selection includes local MCP commands or plugin entries. OpenCode can run these when it loads the restored configuration. Only continue if you trust this profile’s source.</p></div></div><label className="executable-consent-check"><input type="checkbox" checked={allowExecutableConfiguration} onChange={(event) => setAllowExecutableConfiguration(event.target.checked)} /><span className="custom-check"><Check size={12} /></span><span>I trust these executable configuration entries and explicitly allow restoring them.</span></label></div>}
      <label className="confirm-apply"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span className="custom-check"><Check size={12} /></span><span>I understand this will write selected resources to this device. A pre-restore backup will be created.</span></label>
      {unresolved > 0 && <p className="inline-validation" role="status">Choose replace or keep for each selected conflict ({unresolved} remaining).</p>}
    </div>
    <div className="dialog-footer"><button type="button" className="button button-secondary" onClick={onBack} disabled={working}>Cancel</button><button type="button" className="button button-primary" disabled={!confirmed || working || unresolved > 0 || selectedSections.length === 0 || (requiresExecutableConsent && !allowExecutableConfiguration)} onClick={onApply}>{working && <LoaderCircle className="spin" size={15} />}<ArrowDownToLine size={15} />Apply selected</button></div>
  </>;
}

function StatusLabel({ status }: { status: PreviewItem["status"] }) {
  const tone = status === "added" ? "green" : status === "conflict" ? "amber" : status === "unsupported" ? "red" : "neutral";
  const label = status === "added" ? "New" : status === "conflict" ? "Conflict" : status === "unsupported" ? "Unsupported" : "Unchanged";
  return <Badge tone={tone}>{label}</Badge>;
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return <div className="meta-item"><span>{label}</span><strong>{value}</strong></div>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
