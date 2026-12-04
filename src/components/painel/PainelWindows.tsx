import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { COFRES_FILE_ROUTE, COFRES_ORGANIZER_ROUTE, type CofreEntry, type Organizer } from "../../../shared/cofres";
import type { SecretsState } from "../../../shared/cofre-secrets";
import type { PainelWindow } from "../../../shared/painel";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { serverFetch } from "@/lib/relay-server";
import { routineDateTime } from "@/lib/routine-display";
import { api } from "@/state/api";
import type { AppState } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { cofreFileUrl } from "../cofres/CofresPage";
import { problemText } from "../cofres/problem-text";

const DAY = 86_400_000;
const ROWS = 6;
const field = "min-w-0 flex-1 rounded-lg bg-inset px-3 py-1.5 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent";
const row = "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-ink hover:bg-raised";

export interface PainelData {
  organizer: Organizer | null;
  recent: CofreEntry[] | null;
  secrets: SecretsState | null;
  brainstormPath: string | null;
}

/** The parts of the app's state the panel draws. */
export type PainelState = Pick<AppState, "bots" | "routines" | "notifications">;
const pick = (state: AppState): PainelState => ({ bots: state.bots, routines: state.routines, notifications: state.notifications });
const samePick = (a: PainelState, b: PainelState) => a.bots === b.bots && a.routines === b.routines && a.notifications === b.notifications;
export const usePainelState = () => useStoreSelector(pick, samePick);

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const openTodos = (data: PainelData) => data.organizer?.todos.filter((one) => !one.done) ?? [];
const pendingReminders = (data: PainelData) => data.organizer?.reminders.filter((one) => !one.done) ?? [];
const busyBots = (state: PainelState) => state.bots.filter((bot) => bot.activity === "waiting-on-you" || bot.activity === "working" || bot.busy || bot.unread);
const upcomingRoutines = (state: PainelState) => state.routines
  .filter((one) => one.enabled && one.nextRunAt != null && one.nextRunAt < Date.now() + 7 * DAY)
  .sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0));

/** How much a window needs the person now; the auto order puts the highest first. */
export function painelWeight(window: PainelWindow, state: PainelState, data: PainelData): number {
  const now = Date.now();
  switch (window) {
    case "tasks": return busyBots(state).reduce((sum, bot) => sum + (bot.activity === "waiting-on-you" ? 3 : 1), 0);
    case "routines": return upcomingRoutines(state).filter((one) => (one.nextRunAt ?? 0) < now + DAY).length * 0.7;
    case "reminders": return pendingReminders(data).reduce((sum, one) => sum + (one.at < now ? 2 : one.at < now + DAY ? 1 : 0), 0);
    case "todos": return openTodos(data).reduce((sum, one) => sum + (one.due && one.due <= today() ? 2 : 0.2), 0);
    case "notices": return state.notifications.filter((one) => !one.read).length;
    case "projects": return (data.organizer?.projects.filter((one) => one.status === "active").length ?? 0) * 0.3;
    case "files": return data.recent?.some((one) => one.modified > now - DAY) ? 0.5 : 0.1;
    case "brainstorm": return 0;
    case "secrets": return data.secrets?.open ? 1.5 : 0;
  }
}

/** What the window's header shows beside its title, or null for nothing. */
export function painelCount(window: PainelWindow, state: PainelState, data: PainelData): number | null {
  switch (window) {
    case "tasks": return busyBots(state).length;
    case "routines": return upcomingRoutines(state).length;
    case "reminders": return pendingReminders(data).length;
    case "todos": return openTodos(data).length;
    case "notices": return state.notifications.filter((one) => !one.read).length;
    case "projects": return data.organizer?.projects.filter((one) => one.status === "active").length ?? null;
    default: return null;
  }
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-2 py-1.5 text-[13px] text-ink-tertiary">{children}</p>;

export function PainelWindowBody({ window, data, onOrganizer }: { window: PainelWindow; data: PainelData; onOrganizer: (next: Organizer) => void }) {
  const state = usePainelState();
  const dispatch = useStoreDispatch();
  const [problem, setProblem] = useState<string | null>(null);
  const change = async (body: Record<string, unknown>) => {
    setProblem(null);
    try { onOrganizer(await api<Organizer>(COFRES_ORGANIZER_ROUTE, { method: "POST", body: JSON.stringify(body) })); return true; } catch (error) { setProblem(problemText(error)); return false; }
  };
  const alert = problem && <p role="alert" className="px-2 text-[12px] text-danger">{problem}</p>;
  const botName = (id: string) => state.bots.find((bot) => bot.id === id)?.name ?? "";

  if (window === "tasks") {
    const bots = busyBots(state);
    if (!bots.length) return <Empty>{t("painel.tasks.none")}</Empty>;
    return <ul>{bots.slice(0, ROWS).map((bot) => (
      <li key={bot.id}><button type="button" className={row} onClick={() => dispatch({ type: "select", id: bot.id })}>
        <span className="min-w-0 flex-1 truncate">{bot.name}</span>
        <span className="shrink-0 text-[12px] text-ink-secondary">{t(bot.activity === "waiting-on-you" ? "painel.tasks.waiting" : bot.activity === "working" || bot.busy ? "painel.tasks.working" : "painel.tasks.unread")}</span>
      </button></li>
    ))}</ul>;
  }
  if (window === "routines") {
    const routines = upcomingRoutines(state);
    return <>
      {routines.length ? <ul>{routines.slice(0, ROWS).map((one) => (
        <li key={one.id}><button type="button" className={row} onClick={() => dispatch({ type: "showRoutines", view: "calendar", routineId: one.id })}>
          <span className="min-w-0 flex-1 truncate">{one.name}<span className="text-ink-tertiary"> · {botName(one.botId)}</span></span>
          <span className="shrink-0 text-[12px] text-ink-secondary">{routineDateTime(one.nextRunAt!)}</span>
        </button></li>
      ))}</ul> : <Empty>{t("painel.routines.none")}</Empty>}
      <button type="button" className="ui-button mt-1" onClick={() => dispatch({ type: "showRoutines", view: "calendar" })}>{t("painel.routines.calendar")}</button>
    </>;
  }
  if (window === "notices") {
    const notices = state.notifications.slice(0, ROWS);
    if (!notices.length) return <Empty>{t("painel.notices.none")}</Empty>;
    return <ul>{notices.map((one) => (
      <li key={one.id}><button type="button" className={row} onClick={() => dispatch({ type: "select", id: one.botId })}>
        <span className={one.read ? "size-2 shrink-0" : "size-2 shrink-0 rounded-full bg-accent"} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{one.title}<span className="text-ink-tertiary"> · {one.botName}</span></span>
        <span className="shrink-0 text-[12px] text-ink-tertiary">{relativeTime(one.at)}</span>
      </button></li>
    ))}</ul>;
  }
  if (window === "reminders" || window === "todos" || window === "projects") {
    if (!data.organizer) return <Empty>{t("painel.loading")}</Empty>;
    if (window === "reminders") {
      const reminders = pendingReminders(data);
      return <>{alert}{reminders.length ? <ul>{reminders.slice(0, ROWS).map((one) => (
        <li key={one.id} className={row}>
          <input type="checkbox" aria-label={t("painel.done", { title: one.title })} onChange={() => void change({ action: "update", kind: "reminder", id: one.id, done: true })} />
          <span className="min-w-0 flex-1 truncate">{one.title}</span>
          <span className={one.at < Date.now() ? "shrink-0 text-[12px] text-danger" : "shrink-0 text-[12px] text-ink-secondary"}>{routineDateTime(one.at)}</span>
        </li>
      ))}</ul> : <Empty>{t("painel.reminders.none")}</Empty>}
      <button type="button" className="ui-button mt-1" onClick={() => dispatch({ type: "showCofres", tab: "organizer" })}>{t("painel.organizer")}</button></>;
    }
    if (window === "todos") return <TodoWindow data={data} change={change} alert={alert} />;
    const projects = data.organizer.projects.filter((one) => one.status !== "done");
    return <>{projects.length ? <ul>{projects.slice(0, ROWS).map((one) => {
      const open = data.organizer!.todos.filter((todo) => todo.projectId === one.id && !todo.done).length;
      return <li key={one.id}><button type="button" className={row} onClick={() => dispatch({ type: "showCofres", tab: "organizer" })}>
        <span className="min-w-0 flex-1 truncate">{one.name}</span>
        <span className="shrink-0 text-[12px] text-ink-secondary">{t(one.status === "paused" ? "cofres.project.paused" : "painel.projects.open", { count: open })}</span>
      </button></li>;
    })}</ul> : <Empty>{t("painel.projects.none")}</Empty>}</>;
  }
  if (window === "files") {
    if (!data.recent) return <Empty>{t("painel.loading")}</Empty>;
    return <>{data.recent.length ? <ul>{data.recent.slice(0, ROWS).map((one) => (
      <li key={one.path}><a className={row} href={cofreFileUrl(one.path)} target="_blank" rel="noreferrer" title={one.path}>
        <span className="min-w-0 flex-1 truncate">{one.name}<span className="text-ink-tertiary"> · {one.path.split("/").slice(0, -1).join("/")}</span></span>
        <span className="shrink-0 text-[12px] text-ink-tertiary">{relativeTime(one.modified)}</span>
      </a></li>
    ))}</ul> : <Empty>{t("painel.files.none")}</Empty>}
    <button type="button" className="ui-button mt-1" onClick={() => dispatch({ type: "showCofres", tab: "files" })}>{t("painel.files.all")}</button></>;
  }
  if (window === "brainstorm") return <BrainstormWindow path={data.brainstormPath} />;
  const secrets = data.secrets;
  const status = !secrets ? t("painel.loading") : !secrets.set ? t("painel.secrets.notSet") : secrets.open ? t("painel.secrets.open", { count: secrets.items.length }) : t("painel.secrets.locked", { count: secrets.items.length });
  return <>
    <p className="px-2 py-1.5 text-[13px] text-ink-secondary">{status}</p>
    <button type="button" className="ui-button mt-1" onClick={() => dispatch({ type: "showCofres", tab: "secrets" })}>{t("painel.secrets.go")}</button>
  </>;
}

function TodoWindow({ data, change, alert }: { data: PainelData; change: (body: Record<string, unknown>) => Promise<boolean>; alert: ReactNode }) {
  const [title, setTitle] = useState("");
  const todos = openTodos(data);
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    void change({ action: "add", kind: "todo", title }).then((ok) => ok && setTitle(""));
  };
  return <>
    {alert}
    {todos.length ? <ul>{todos.slice(0, ROWS).map((one) => (
      <li key={one.id} className={row}>
        <input type="checkbox" aria-label={t("painel.done", { title: one.title })} onChange={() => void change({ action: "update", kind: "todo", id: one.id, done: true })} />
        <span className="min-w-0 flex-1 truncate">{one.title}</span>
        {one.due && <span className={one.due <= today() ? "shrink-0 text-[12px] text-danger" : "shrink-0 text-[12px] text-ink-secondary"}>{one.due}</span>}
      </li>
    ))}</ul> : <Empty>{t("painel.todos.none")}</Empty>}
    <form className="mt-1 flex gap-2" onSubmit={add}>
      <input className={field} aria-label={t("painel.todos.new")} placeholder={t("painel.todos.new")} value={title} onChange={(event) => setTitle(event.target.value)} />
      <button type="submit" className="ui-button" disabled={!title.trim()}>{t("common.add")}</button>
    </form>
  </>;
}

function BrainstormWindow({ path }: { path: string | null }) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    void serverFetch(`${COFRES_FILE_ROUTE}?path=${encodeURIComponent(path)}`).then(async (res) => {
      const body = res.ok ? await res.text() : "";
      if (live) { setText(body); setSaved(body); }
    }, () => live && setText(""));
    return () => { live = false; };
  }, [path]);
  if (!path || text === null) return <Empty>{t("painel.loading")}</Empty>;
  const save = async () => {
    setProblem(null);
    try { await api(COFRES_FILE_ROUTE, { method: "PUT", body: JSON.stringify({ path, content: text }) }); setSaved(text); } catch (error) { setProblem(problemText(error)); }
  };
  return <div className="flex flex-col gap-2">
    <textarea className="min-h-32 w-full resize-y rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent" aria-label={t("painel.window.brainstorm")} placeholder={t("painel.brainstorm.placeholder")} value={text} onChange={(event) => setText(event.target.value)} />
    {problem && <p role="alert" className="text-[12px] text-danger">{problem}</p>}
    <div className="flex items-center gap-2">
      <button type="button" className="ui-button ui-button-primary" disabled={text === saved} onClick={() => void save()}>{t("common.save")}</button>
      <span className="truncate text-[12px] text-ink-tertiary" title={path}>{path}</span>
    </div>
  </div>;
}
