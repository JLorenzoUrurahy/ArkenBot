/** The Cofres: the person's folders of notes and files, and the reminders, to-dos and projects that point into them. */
export const COFRES_ROUTE = "/api/cofres";
export const COFRES_LIST_ROUTE = "/api/cofres/list";
export const COFRES_FILE_ROUTE = "/api/cofres/file";
export const COFRES_UPLOAD_ROUTE = "/api/cofres/upload";
export const COFRES_FOLDER_ROUTE = "/api/cofres/folder";
export const COFRES_MOVE_ROUTE = "/api/cofres/move";
export const COFRES_COPY_ROUTE = "/api/cofres/copy";
export const COFRES_DELETE_ROUTE = "/api/cofres/delete";
export const COFRES_SEARCH_ROUTE = "/api/cofres/search";
export const COFRES_TRASH_ROUTE = "/api/cofres/trash";
export const COFRES_ORGANIZER_ROUTE = "/api/cofres/organizer";
export const COFRES_FILES_INTERNAL = "/api/internal/cofres/files";
export const COFRES_ORGANIZER_INTERNAL = "/api/internal/cofres/organizer";

export interface CofreEntry {
  name: string;
  /** Relative to the Cofres folder, with "/" between parts: "Main/Notes/Plan.md". */
  path: string;
  kind: "folder" | "file";
  size: number;
  modified: number;
}

export interface TrashItem {
  id: string;
  /** Where it was. */
  path: string;
  kind: "folder" | "file";
  deletedAt: number;
  /** When it is removed for good. */
  expiresAt: number;
}

export interface SearchHit {
  path: string;
  kind: "folder" | "file";
  /** A line around the match in a text file, or null for a name match. */
  snippet: string | null;
}

export type ProjectStatus = "active" | "paused" | "done";

export interface Project {
  id: string;
  name: string;
  status: ProjectStatus;
  notes: string;
  /** A Cofres path this project points to, or null. */
  link: string | null;
  created: number;
}

export interface Todo {
  id: string;
  title: string;
  done: boolean;
  projectId: string | null;
  /** A day, YYYY-MM-DD, or null. */
  due: string | null;
  link: string | null;
  created: number;
}

export interface Reminder {
  id: string;
  title: string;
  notes: string;
  /** When to remind, in milliseconds since 1970. */
  at: number;
  /** Set once the reminder went out. */
  sentAt: number | null;
  done: boolean;
  link: string | null;
  created: number;
}

export interface Organizer {
  projects: Project[];
  todos: Todo[];
  reminders: Reminder[];
}
