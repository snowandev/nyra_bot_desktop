import { invoke } from "@tauri-apps/api/core";

// Folders are stored by the Rust side, next to the conversations; it validates names and colors again

// The colors a folder can take; each has its shade for the light and the dark theme (folders.css)
export const FOLDER_COLORS = ["violet", "blue", "green", "amber", "coral", "pink"] as const;
// One of those, or the user's own as "#rrggbb" (folderColor.ts)
export type FolderColor = (typeof FOLDER_COLORS)[number] | `#${string}`;

export type Folder = {
  id: string;
  name: string;
  // Without one it takes Nyra's accent
  color?: FolderColor | null;
};

// What its home shows of each saved conversation, and the files attached in them
export type FolderOverview = {
  conversations: { id: string; updatedAt: number; lastRole: string | null; lastText: string | null }[];
  files: {
    id: string;
    conversationId: string;
    name: string;
    kind: string | null;
    mimeType: string | null;
    // A web page read from a pasted link
    page: boolean;
  }[];
};

export const listFolders = () => invoke<Folder[]>("list_folders");
export const createFolder = (id: string, name: string) => invoke<Folder>("create_folder", { id, name });
// Resolves to the name as stored (trimmed)
export const renameFolder = (id: string, name: string) => invoke<string>("rename_folder", { id, name });
// null takes the color away
export const setFolderColor = (id: string, color: FolderColor | null) => invoke<void>("set_folder_color", { id, color });
// Its conversations go back to the general list
export const deleteFolder = (id: string) => invoke<void>("delete_folder", { id });
export const folderOverview = (folderId: string) => invoke<FolderOverview>("folder_overview", { folderId });
