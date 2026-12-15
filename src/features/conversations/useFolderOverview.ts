import { useEffect, useState } from "react";
import { type FolderOverview, folderOverview } from "./folderStorage";

// What is saved of a folder's conversations and files, read again when what it holds changes (refresh). Until it
// arrives, or if it can't be read, the home still lists the conversations by their titles.
export function useFolderOverview(folderId: string, refresh: string) {
  const [overview, setOverview] = useState<FolderOverview | null>(null);
  useEffect(() => {
    let cancelled = false;
    folderOverview(folderId)
      .then((found) => {
        if (!cancelled) setOverview(found);
      })
      // The dates, last lines and files only add to the list; without them it is still complete
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [folderId, refresh]);
  return overview;
}
