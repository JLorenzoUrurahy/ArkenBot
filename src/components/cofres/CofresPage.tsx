import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Copy, Download, FilePlus, FileText, Folder, FolderPlus, Image as ImageIcon, Pencil, RotateCcw, Search, Trash2, Upload, X } from "lucide-react";

import {
  COFRES_COPY_ROUTE, COFRES_DELETE_ROUTE, COFRES_FILE_ROUTE, COFRES_FOLDER_ROUTE, COFRES_LIST_ROUTE, COFRES_MOVE_ROUTE, COFRES_SEARCH_ROUTE,
  COFRES_TRASH_ROUTE, COFRES_UPLOAD_ROUTE, type CofreEntry, type SearchHit, type TrashItem,
} from "../../../shared/cofres";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { serverFetch } from "@/lib/relay-server";
import { api, ApiError } from "@/state/api";
import type { CofresTab } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { formatSize, previewKind } from "../team-files/TeamFilesPage";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { CofreSecretsPanel } from "./CofreSecretsPanel";
import { CofresOrganizer } from "./CofresOrganizer";
import { DigestorPanel } from "./DigestorPanel";
import { problemText } from "./problem-text";

const UPLOAD_MAX = 50 * 1024 * 1024;
const EDIT_MAX = 2 * 1024 * 1024;
const DRAG_TYPE = "application/x-cofre-path";

export const cofreFileUrl = (path: string, download = false) => `${COFRES_FILE_ROUTE}?path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`;
const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
const nameOf = (path: string) => path.split("/").at(-1) ?? path;
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) });

async function uploadTo(folder: string, file: File): Promise<void> {
  if (file.size > UPLOAD_MAX) throw new ApiError("413", 413, { error: t("teamFiles.error.tooLarge", { mb: UPLOAD_MAX / 1024 / 1024 }) });
  const res = await serverFetch(`${COFRES_UPLOAD_ROUTE}?path=${encodeURIComponent(folder)}&name=${encodeURIComponent(file.name)}`, {
    method: "PUT", body: file, headers: { "content-type": "application/octet-stream" },
  });
  if (!res.ok) throw new ApiError(`${res.status}`, res.status, await res.json().catch(() => ({})));
}

type Tab = CofresTab;
const TAB_KEY = { files: "cofres.tab.files", organizer: "cofres.tab.organizer", secrets: "cofreSecrets.title", digestor: "digestor.title", trash: "cofres.tab.trash" } as const;
type Editing = { kind: "folder" } | { kind: "note" } | { kind: "rename"; entry: CofreEntry } | { kind: "copy"; entry: CofreEntry } | null;
type Preview = { entry: Pick<CofreEntry, "path" | "name" | "size">; text?: string; draft?: string; tooLarge?: boolean } | null;

export function CofresPage() {
  const dispatch = useStoreDispatch();
  const wantedTab = useStoreSelector((state) => state.cofresTab);
  const [tab, setTab] = useState<Tab>(wantedTab ?? "files");
  useEffect(() => { if (wantedTab) setTab(wantedTab); }, [wantedTab]);
  const [folder, setFolder] = useState("");
  const [entries, setEntries] = useState<CofreEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<Preview>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async (path: string) => {
    try {
      const answer = await api<{ entries: CofreEntry[] }>(`${COFRES_LIST_ROUTE}?path=${encodeURIComponent(path)}`);
      setEntries(answer.entries);
      setFailed(false);
    } catch (error) {
      if (path && error instanceof ApiError && error.status === 404) { setFolder(""); return; }
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(folder); }, [folder, load]);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);

  const act = async (work: () => Promise<unknown>) => {
    setProblem(null);
    try { await work(); } catch (error) { setProblem(problemText(error)); }
    await load(folder);
  };
  const upload = (into: string, files: readonly File[]) => act(async () => {
    try {
      for (const file of files) { setBusy(file.name); await uploadTo(into, file); }
    } finally { setBusy(null); }
  });
  const go = (path: string) => { setPreview(null); setHits(null); setFolder(path); };

  const submitName = () => {
    const wanted = name.trim();
    if (!wanted || !editing) return;
    const current = editing;
    setEditing(null);
    if (current.kind === "folder") return void act(() => post(COFRES_FOLDER_ROUTE, { path: join(folder, wanted) }));
    if (current.kind === "note") {
      const path = join(folder, /\.[a-z0-9]+$/i.test(wanted) ? wanted : `${wanted}.md`);
      return void act(async () => {
        await api(COFRES_FILE_ROUTE, { method: "PUT", body: JSON.stringify({ path, content: `# ${wanted.replace(/\.md$/i, "")}\n\n`, mode: "create" }) });
        await open({ path, name: nameOf(path), size: 0, kind: "file", modified: Date.now() }, true);
      });
    }
    const to = join(parentOf(current.entry.path), wanted);
    void act(() => post(current.kind === "rename" ? COFRES_MOVE_ROUTE : COFRES_COPY_ROUTE, { from: current.entry.path, to }));
  };
  const remove = (entry: CofreEntry) => {
    if (!window.confirm(t("cofres.deleteConfirm", { name: entry.name }))) return;
    if (preview?.entry.path === entry.path) setPreview(null);
    void act(() => post(COFRES_DELETE_ROUTE, { path: entry.path }));
  };
  const open = async (entry: CofreEntry, edit = false) => {
    if (entry.kind === "folder") return go(entry.path);
    if (previewKind(entry.name) !== "text") return setPreview({ entry });
    if (entry.size > EDIT_MAX) return setPreview({ entry, tooLarge: true });
    const res = await serverFetch(cofreFileUrl(entry.path)).catch(() => null);
    const text = res?.ok ? await res.text() : "";
    setPreview({ entry, text, ...(edit ? { draft: text } : {}) });
  };
  const saveNote = () => {
    if (!preview || preview.draft === undefined) return;
    const { entry, draft } = preview;
    void act(async () => {
      await api(COFRES_FILE_ROUTE, { method: "PUT", body: JSON.stringify({ path: entry.path, content: draft }) });
      setPreview({ entry, text: draft });
    });
  };
  const search = (event: React.FormEvent) => {
    event.preventDefault();
    const wanted = query.trim();
    if (!wanted) return setHits(null);
    void api<{ hits: SearchHit[] }>(`${COFRES_SEARCH_ROUTE}?q=${encodeURIComponent(wanted)}`).then((answer) => setHits(answer.hits), (error) => setProblem(problemText(error)));
  };
  const dropOn = (target: string) => (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const moved = event.dataTransfer.getData(DRAG_TYPE);
    if (moved) {
      if (moved !== target && parentOf(moved) !== target && !target.startsWith(`${moved}/`)) void act(() => post(COFRES_MOVE_ROUTE, { from: moved, to: join(target, nameOf(moved)) }));
      return;
    }
    const files = [...(event.dataTransfer.files ?? [])];
    if (files.length && target) void upload(target, files);
  };
  const crumbs = folder ? folder.split("/") : [];
  const canWrite = folder !== "";

  return (
    <ToolPage label={t("sidebar.nav.cofres")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("sidebar.nav.cofres")}</h1>
        {tab === "files" && (
          <ToolPageActions>
            <button type="button" className="ui-button" onClick={() => { setName(""); setEditing({ kind: "folder" }); }}><FolderPlus size={15} />{t("teamFiles.newFolder")}</button>
            {canWrite && <button type="button" className="ui-button" onClick={() => { setName(""); setEditing({ kind: "note" }); }}><FilePlus size={15} />{t("cofres.newNote")}</button>}
            {canWrite && <button type="button" className="ui-button ui-button-primary" disabled={busy !== null} onClick={() => picker.current?.click()}><Upload size={15} />{t("teamFiles.upload")}</button>}
            <input ref={picker} type="file" multiple hidden data-testid="cofres-picker" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; if (files.length) void upload(folder, files); }} />
          </ToolPageActions>
        )}
      </ToolPageHeader>
      <div
        className={cn("relative min-h-0 flex-1 overflow-y-auto", dragging && "bg-accent/5")}
        onDragOver={(event) => { if (tab === "files" && canWrite) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={dropOn(folder)}
      >
        <div className="mx-auto w-full max-w-5xl p-4 sm:p-6">
          <p className="mb-3 text-[13px] text-ink-secondary">{t("cofres.intro")}</p>
          <div role="tablist" aria-label={t("sidebar.nav.cofres")} className="mb-4 flex flex-wrap gap-1">
            {(["files", "organizer", "secrets", "digestor", "trash"] as const).map((one) => (
              <button key={one} type="button" role="tab" aria-selected={tab === one} className={cn("ui-button", tab === one && "ui-button-primary")} onClick={() => setTab(one)}>
                {t(TAB_KEY[one])}
              </button>
            ))}
          </div>
          {problem && <p role="alert" className="mb-2 text-[13px] text-danger">{problem}</p>}
          {tab === "organizer" ? <CofresOrganizer onOpen={(path) => { setTab("files"); go(parentOf(path)); }} />
            : tab === "secrets" ? <CofreSecretsPanel />
            : tab === "digestor" ? <DigestorPanel />
            : tab === "trash" ? <CofresTrash onProblem={setProblem} />
              : (
                <>
                  <form className="mb-3 flex items-center gap-2" role="search" onSubmit={search}>
                    <input aria-label={t("cofres.search")} placeholder={t("cofres.search")} className="min-w-0 flex-1 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent" value={query} onChange={(event) => setQuery(event.target.value)} />
                    <button type="submit" className="ui-icon-button" aria-label={t("cofres.search")}><Search size={15} /></button>
                    {hits && <button type="button" className="ui-icon-button" aria-label={t("common.close")} onClick={() => { setHits(null); setQuery(""); }}><X size={15} /></button>}
                  </form>
                  <nav aria-label={t("sidebar.nav.cofres")} className="mb-3 flex flex-wrap items-center gap-1 text-[14px]">
                    <button type="button" className="rounded px-1 text-ink-secondary hover:text-ink" onClick={() => go("")}>{t("sidebar.nav.cofres")}</button>
                    {crumbs.map((part, index) => {
                      const path = crumbs.slice(0, index + 1).join("/");
                      return (
                        <span key={path} className="flex items-center gap-1">
                          <span className="text-ink-secondary">/</span>
                          <button type="button" aria-current={index === crumbs.length - 1 ? "page" : undefined} className="rounded px-1 text-ink hover:underline"
                            onDragOver={(event) => event.preventDefault()} onDrop={dropOn(path)} onClick={() => go(path)}>{part}</button>
                        </span>
                      );
                    })}
                  </nav>
                  {busy && <p role="status" className="mb-2 text-[13px] text-ink-secondary">{t("teamFiles.uploading", { name: busy })}</p>}
                  {editing && (
                    <form className="mb-3 flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); submitName(); }}>
                      <input autoFocus aria-label={t(editing.kind === "folder" ? "teamFiles.folderName" : editing.kind === "note" ? "cofres.noteName" : "teamFiles.newName")} className="min-w-0 flex-1 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent" value={name} onChange={(event) => setName(event.target.value)} />
                      <button type="submit" className="ui-button ui-button-primary">{t(editing.kind === "rename" ? "teamFiles.save" : "teamFiles.create")}</button>
                      <button type="button" className="ui-button" onClick={() => setEditing(null)}>{t("common.cancel")}</button>
                    </form>
                  )}
                  {dragging && <p className="mb-2 text-center text-[13px] text-accent-text">{t("teamFiles.drop")}</p>}
                  {hits ? (
                    <ul aria-label={t("cofres.search")} data-cofres-hits={hits.length} className="divide-y divide-hairline/40 overflow-hidden rounded-xl border border-hairline/40 bg-card">
                      {hits.length === 0 && <li className="px-3 py-3 text-[13px] text-ink-secondary">{t("cofres.searchNone")}</li>}
                      {hits.map((hit) => (
                        <li key={hit.path}>
                          <button type="button" className="block w-full px-3 py-2.5 text-left" onClick={() => (hit.kind === "folder" ? go(hit.path) : void (go(parentOf(hit.path)), open({ path: hit.path, name: nameOf(hit.path), kind: "file", size: 0, modified: 0 })))}>
                            <span className="block truncate text-[14px] text-ink">{hit.path}</span>
                            {hit.snippet && <span className="block truncate text-[12px] text-ink-secondary">…{hit.snippet}…</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : failed && !entries ? (
                    <section role="alert" className="px-6 py-16 text-center">
                      <p className="text-[14px] text-ink-secondary">{t("cofres.loadFailed")}</p>
                      <button type="button" className="ui-button mt-4" onClick={() => void load(folder)}>{t("common.tryAgain")}</button>
                    </section>
                  ) : entries && entries.length === 0 ? (
                    <section className="rounded-xl border border-dashed border-hairline px-6 py-12 text-center">
                      <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-2xl bg-accent/10 text-accent"><Folder size={20} /></div>
                      <h2 className="text-[16px] font-semibold text-ink">{t("teamFiles.empty.title")}</h2>
                      <p className="mx-auto mt-1 max-w-sm text-[13px] leading-relaxed text-ink-secondary">{t("cofres.empty")}</p>
                    </section>
                  ) : entries ? (
                    <ul aria-label={folder || t("sidebar.nav.cofres")} data-cofres-entries={entries.length} className="divide-y divide-hairline/40 overflow-hidden rounded-xl border border-hairline/40 bg-card">
                      {entries.map((entry) => {
                        const Icon = entry.kind === "folder" ? Folder : previewKind(entry.name) === "picture" ? ImageIcon : FileText;
                        return (
                          <li key={entry.path} data-cofre={entry.path} draggable className="flex items-center gap-3 px-3 py-2.5"
                            onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, entry.path); event.dataTransfer.effectAllowed = "move"; }}
                            {...(entry.kind === "folder" ? { onDragOver: (event: DragEvent) => event.preventDefault(), onDrop: dropOn(entry.path) } : {})}>
                            <Icon size={18} className="shrink-0 text-ink-secondary" aria-hidden />
                            <button type="button" className="min-w-0 flex-1 text-left" aria-label={t("teamFiles.open", { name: entry.name })} onClick={() => void open(entry)}>
                              <span className="block truncate text-[14px] text-ink">{entry.name}</span>
                              <span className="block truncate text-[12px] text-ink-secondary">{[entry.kind === "file" ? formatSize(entry.size) : "", relativeTime(entry.modified, Date.now())].filter(Boolean).join(" · ")}</span>
                            </button>
                            {entry.kind === "file" && <a className="ui-icon-button" href={cofreFileUrl(entry.path, true)} download={entry.name} aria-label={t("teamFiles.download")} title={t("teamFiles.download")}><Download size={15} /></a>}
                            <button type="button" className="ui-icon-button" aria-label={t("teamFiles.rename")} title={t("teamFiles.rename")} onClick={() => { setName(entry.name); setEditing({ kind: "rename", entry }); }}><Pencil size={15} /></button>
                            <button type="button" className="ui-icon-button" aria-label={t("cofres.copy")} title={t("cofres.copy")} onClick={() => { setName(t("cofres.copyName", { name: entry.name })); setEditing({ kind: "copy", entry }); }}><Copy size={15} /></button>
                            <button type="button" className="ui-icon-button" aria-label={t("teamFiles.delete")} title={t("teamFiles.delete")} onClick={() => remove(entry)}><Trash2 size={15} /></button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  {preview && (
                    <section aria-label={preview.entry.name} className="mt-4 rounded-xl border border-hairline/40 bg-card">
                      <header className="flex items-center gap-2 border-b border-hairline/40 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">{preview.entry.path}</span>
                        {preview.text !== undefined && preview.draft === undefined && <button type="button" className="ui-button" onClick={() => setPreview({ ...preview, draft: preview.text })}><Pencil size={15} />{t("cofres.edit")}</button>}
                        {preview.draft !== undefined && <button type="button" className="ui-button ui-button-primary" onClick={saveNote}>{t("common.save")}</button>}
                        <a className="ui-icon-button" href={cofreFileUrl(preview.entry.path, true)} download={preview.entry.name} aria-label={t("teamFiles.download")}><Download size={15} /></a>
                        <button type="button" className="ui-icon-button" aria-label={t("teamFiles.closePreview")} onClick={() => setPreview(null)}><X size={15} /></button>
                      </header>
                      <div className="max-h-[65vh] overflow-auto p-3">
                        {preview.draft !== undefined ? (
                          <textarea aria-label={preview.entry.name} data-cofre-editor="" className="h-[55vh] w-full resize-y rounded-lg bg-inset p-3 font-mono text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent"
                            value={preview.draft} onChange={(event) => setPreview({ ...preview, draft: event.target.value })} />
                        ) : previewKind(preview.entry.name) === "picture" ? <img src={cofreFileUrl(preview.entry.path)} alt={preview.entry.name} className="mx-auto max-h-[60vh] max-w-full" />
                          : preview.tooLarge ? <p className="text-[13px] text-ink-secondary">{t("teamFiles.previewTooLarge")}</p>
                            : preview.text !== undefined ? <pre data-cofre-preview="" className="whitespace-pre-wrap break-words text-[13px] text-ink">{preview.text}</pre>
                              : <p className="text-[13px] text-ink-secondary">{t("teamFiles.noPreview")}</p>}
                      </div>
                    </section>
                  )}
                </>
              )}
        </div>
      </div>
    </ToolPage>
  );
}

function CofresTrash({ onProblem }: { onProblem: (text: string | null) => void }) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const load = useCallback(() => api<{ items: TrashItem[] }>(COFRES_TRASH_ROUTE).then((answer) => setItems(answer.items), (error) => onProblem(problemText(error))), [onProblem]);
  useEffect(() => { void load(); }, [load]);
  const act = (path: string, id: string) => {
    onProblem(null);
    void post(path, { id }).catch((error) => onProblem(problemText(error))).then(load);
  };
  if (!items) return null;
  if (!items.length) return <p className="rounded-xl border border-dashed border-hairline px-6 py-12 text-center text-[13px] text-ink-secondary">{t("cofres.trash.empty")}</p>;
  return (
    <ul aria-label={t("cofres.tab.trash")} data-cofres-trash={items.length} className="divide-y divide-hairline/40 overflow-hidden rounded-xl border border-hairline/40 bg-card">
      {items.map((item) => (
        <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
          {item.kind === "folder" ? <Folder size={18} className="shrink-0 text-ink-secondary" aria-hidden /> : <FileText size={18} className="shrink-0 text-ink-secondary" aria-hidden />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] text-ink">{item.path}</span>
            <span className="block truncate text-[12px] text-ink-secondary">{t("cofres.trash.until", { when: relativeTime(item.deletedAt, Date.now()), date: new Date(item.expiresAt).toLocaleDateString() })}</span>
          </span>
          <button type="button" className="ui-button" onClick={() => act(`${COFRES_TRASH_ROUTE}/restore`, item.id)}><RotateCcw size={15} />{t("cofres.trash.restore")}</button>
          <button type="button" className="ui-icon-button" aria-label={t("cofres.trash.purge")} title={t("cofres.trash.purge")}
            onClick={() => { if (window.confirm(t("cofres.trash.purgeConfirm", { name: nameOf(item.path) }))) act(`${COFRES_TRASH_ROUTE}/purge`, item.id); }}><Trash2 size={15} /></button>
        </li>
      ))}
    </ul>
  );
}
