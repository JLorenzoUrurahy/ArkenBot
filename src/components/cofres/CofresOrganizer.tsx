import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bell, FolderKanban, Link2, ListTodo, Trash2 } from "lucide-react";

import { COFRES_ORGANIZER_ROUTE, type Organizer, type ProjectStatus } from "../../../shared/cofres";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { problemText } from "./problem-text";
import { Select } from "../Select";

const field = "min-w-0 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:ring-1 focus:ring-accent";
const STATUS_KEY = { active: "cofres.project.active", paused: "cofres.project.paused", done: "cofres.project.done" } as const;

type Change = { action: "add" | "update" | "remove"; kind: "project" | "todo" | "reminder"; id?: string } & Record<string, unknown>;

/** "2026-12-31T09:00" in the device's time, for a datetime-local field. */
const localInput = (at: number) => {
  const date = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
};

export function CofresOrganizer({ onOpen }: { onOpen: (path: string) => void }) {
  const [data, setData] = useState<Organizer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reminder, setReminder] = useState({ title: "", at: localInput(Date.now() + 3_600_000), link: "" });
  const [todo, setTodo] = useState({ title: "", due: "", projectId: "", link: "" });
  const [project, setProject] = useState({ name: "", link: "" });

  const load = useCallback(() => api<Organizer>(COFRES_ORGANIZER_ROUTE).then(setData, (error) => setProblem(problemText(error))), []);
  useEffect(() => { void load(); }, [load]);
  const change = async (body: Change): Promise<boolean> => {
    setProblem(null);
    try {
      setData(await api<Organizer>(COFRES_ORGANIZER_ROUTE, { method: "POST", body: JSON.stringify(body) }));
      return true;
    } catch (error) {
      setProblem(problemText(error));
      return false;
    }
  };
  const submit = (event: FormEvent, body: Change, reset: () => void) => {
    event.preventDefault();
    void change(body).then((ok) => ok && reset());
  };
  const linkButton = (link: string | null) => link && (
    <button type="button" className="ui-icon-button" aria-label={t("cofres.openLink", { path: link })} title={link} onClick={() => onOpen(link)}><Link2 size={15} /></button>
  );
  const remove = (kind: Change["kind"], id: string) => <button type="button" className="ui-icon-button" aria-label={t("common.delete")} onClick={() => void change({ action: "remove", kind, id })}><Trash2 size={15} /></button>;
  if (!data) return problem ? <p role="alert" className="text-[13px] text-danger">{problem}</p> : null;
  const projectName = (id: string | null) => data.projects.find((one) => one.id === id)?.name;

  return (
    <div className="grid gap-4 lg:grid-cols-3" data-cofres-organizer="">
      {problem && <p role="alert" className="text-[13px] text-danger lg:col-span-3">{problem}</p>}
      <section aria-label={t("cofres.reminders")} className="rounded-xl border border-hairline/40 bg-card p-3">
        <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink"><Bell size={16} />{t("cofres.reminders")}</h2>
        <form className="mb-3 flex flex-col gap-2" onSubmit={(event) => submit(event, { action: "add", kind: "reminder", title: reminder.title, at: new Date(reminder.at).getTime(), link: reminder.link || null }, () => setReminder({ ...reminder, title: "", link: "" }))}>
          <input className={field} aria-label={t("cofres.reminder.title")} placeholder={t("cofres.reminder.title")} value={reminder.title} onChange={(event) => setReminder({ ...reminder, title: event.target.value })} />
          <input className={field} type="datetime-local" aria-label={t("cofres.reminder.at")} value={reminder.at} onChange={(event) => setReminder({ ...reminder, at: event.target.value })} />
          <input className={field} aria-label={t("cofres.link")} placeholder={t("cofres.link")} value={reminder.link} onChange={(event) => setReminder({ ...reminder, link: event.target.value })} />
          <button type="submit" className="ui-button ui-button-primary self-start" disabled={!reminder.title.trim() || !reminder.at}>{t("common.add")}</button>
        </form>
        <ul className="flex flex-col gap-1">
          {data.reminders.length === 0 && <li className="text-[13px] text-ink-secondary">{t("cofres.nothingYet")}</li>}
          {data.reminders.map((one) => (
            <li key={one.id} data-reminder={one.title} className="flex items-center gap-2">
              <input type="checkbox" aria-label={one.title} checked={one.done} onChange={(event) => void change({ action: "update", kind: "reminder", id: one.id, done: event.target.checked })} />
              <span className="min-w-0 flex-1">
                <span className={one.done ? "block truncate text-[13px] text-ink-secondary line-through" : "block truncate text-[13px] text-ink"}>{one.title}</span>
                <span className="block text-[12px] text-ink-secondary">{new Date(one.at).toLocaleString()}{one.sentAt ? ` · ${t("cofres.reminder.sent")}` : ""}</span>
              </span>
              {linkButton(one.link)}
              {remove("reminder", one.id)}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={t("cofres.todos")} className="rounded-xl border border-hairline/40 bg-card p-3">
        <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink"><ListTodo size={16} />{t("cofres.todos")}</h2>
        <form className="mb-3 flex flex-col gap-2" onSubmit={(event) => submit(event, { action: "add", kind: "todo", title: todo.title, due: todo.due || null, projectId: todo.projectId || null, link: todo.link || null }, () => setTodo({ ...todo, title: "", link: "" }))}>
          <input className={field} aria-label={t("cofres.todo.title")} placeholder={t("cofres.todo.title")} value={todo.title} onChange={(event) => setTodo({ ...todo, title: event.target.value })} />
          <div className="flex gap-2">
            <input className={`${field} flex-1`} type="date" aria-label={t("cofres.todo.due")} value={todo.due} onChange={(event) => setTodo({ ...todo, due: event.target.value })} />
            <Select className="flex-1" aria-label={t("cofres.todo.project")} value={todo.projectId} onChange={(event) => setTodo({ ...todo, projectId: event.target.value })}>
              <option value="">{t("cofres.todo.noProject")}</option>
              {data.projects.filter((one) => one.status !== "done").map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </Select>
          </div>
          <input className={field} aria-label={t("cofres.link")} placeholder={t("cofres.link")} value={todo.link} onChange={(event) => setTodo({ ...todo, link: event.target.value })} />
          <button type="submit" className="ui-button ui-button-primary self-start" disabled={!todo.title.trim()}>{t("common.add")}</button>
        </form>
        <ul className="flex flex-col gap-1">
          {data.todos.length === 0 && <li className="text-[13px] text-ink-secondary">{t("cofres.nothingYet")}</li>}
          {data.todos.map((one) => (
            <li key={one.id} data-todo={one.title} className="flex items-center gap-2">
              <input type="checkbox" aria-label={one.title} checked={one.done} onChange={(event) => void change({ action: "update", kind: "todo", id: one.id, done: event.target.checked })} />
              <span className="min-w-0 flex-1">
                <span className={one.done ? "block truncate text-[13px] text-ink-secondary line-through" : "block truncate text-[13px] text-ink"}>{one.title}</span>
                <span className="block truncate text-[12px] text-ink-secondary">{[one.due, projectName(one.projectId)].filter(Boolean).join(" · ")}</span>
              </span>
              {linkButton(one.link)}
              {remove("todo", one.id)}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={t("cofres.projects")} className="rounded-xl border border-hairline/40 bg-card p-3">
        <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink"><FolderKanban size={16} />{t("cofres.projects")}</h2>
        <form className="mb-3 flex flex-col gap-2" onSubmit={(event) => submit(event, { action: "add", kind: "project", name: project.name, link: project.link || null }, () => setProject({ name: "", link: "" }))}>
          <input className={field} aria-label={t("cofres.project.name")} placeholder={t("cofres.project.name")} value={project.name} onChange={(event) => setProject({ ...project, name: event.target.value })} />
          <input className={field} aria-label={t("cofres.link")} placeholder={t("cofres.link")} value={project.link} onChange={(event) => setProject({ ...project, link: event.target.value })} />
          <button type="submit" className="ui-button ui-button-primary self-start" disabled={!project.name.trim()}>{t("common.add")}</button>
        </form>
        <ul className="flex flex-col gap-1">
          {data.projects.length === 0 && <li className="text-[13px] text-ink-secondary">{t("cofres.nothingYet")}</li>}
          {data.projects.map((one) => (
            <li key={one.id} data-project={one.name} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink">{one.name}</span>
                <span className="block text-[12px] text-ink-secondary">{t("cofres.project.todos", { count: data.todos.filter((todo) => todo.projectId === one.id && !todo.done).length })}</span>
              </span>
              <Select size="sm" aria-label={t("cofres.project.status")} value={one.status} onChange={(event) => void change({ action: "update", kind: "project", id: one.id, status: event.target.value as ProjectStatus })}>
                {(["active", "paused", "done"] as const).map((status) => <option key={status} value={status}>{t(STATUS_KEY[status])}</option>)}
              </Select>
              {linkButton(one.link)}
              {remove("project", one.id)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
