import { LoaderCircle, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { foldForSearch } from "@/shared/lib/search";
import { type DateGroup, dateGroupOf, type FolderRow, whenLabel } from "./folderListing";

type Props = {
  rows: FolderRow[];
  now: number;
  // The conversation Nyra is answering in, if any
  busyId: string | null;
  onOpen: (id: string) => void;
};

// The most recent first; the rest a click away
const SHOWN = 12;
// Below this the list fits at a glance and needs no search
const SEARCH_FROM = 7;

// A folder's conversations, grouped by when they last changed, each with its last line
export function FolderConversations({ rows, now, busyId, onOpen }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [showsAll, setShowsAll] = useState(false);
  const folded = foldForSearch(query.trim());
  const found = folded ? rows.filter((row) => foldForSearch(row.conversation.title).includes(folded)) : rows;
  const shown = showsAll || folded ? found : found.slice(0, SHOWN);
  const groups = shown.reduce<{ group: DateGroup; rows: FolderRow[] }[]>((all, row) => {
    const group = dateGroupOf(row.updatedAt, now);
    const last = all.at(-1);
    if (last?.group === group) last.rows.push(row);
    else all.push({ group, rows: [row] });
    return all;
  }, []);

  return (
    <section className="folder-home-conversations" aria-labelledby="folder-conversations-title">
      <div className="folder-home-section-head">
        <h2 id="folder-conversations-title">{t("conversations.folderHome.conversations")}</h2>
        <span className="folder-home-section-count">{rows.length}</span>
        {rows.length >= SEARCH_FROM && (
          <label className="folder-home-search">
            <Search size={14} strokeWidth={2} aria-hidden="true" />
            <span className="visually-hidden">{t("conversations.folderHome.searchLabel")}</span>
            <input
              type="search"
              value={query}
              placeholder={t("conversations.folderHome.search")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
      </div>
      {groups.map(({ group, rows: inGroup }) => (
        <div key={group} className="folder-home-group">
          <h3>{t(`conversations.folderHome.groups.${group}`)}</h3>
          <ul>
            {inGroup.map(({ conversation, updatedAt, preview }) => (
              <li key={conversation.id}>
                <button type="button" className="folder-home-conversation" onClick={() => onOpen(conversation.id)}>
                  <span className="folder-home-conversation-title">{conversation.title}</span>
                  {conversation.id === busyId ? (
                    <span className="folder-home-conversation-busy">
                      <LoaderCircle size={13} strokeWidth={2} className="spin" aria-hidden="true" />
                      {t("conversations.folderHome.answering")}
                    </span>
                  ) : (
                    <span className="folder-home-conversation-when">{whenLabel(updatedAt, now)}</span>
                  )}
                  {preview && <span className="folder-home-conversation-preview">{preview}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {folded && found.length === 0 && (
        <p className="folder-home-note">{t("conversations.folderHome.noMatches", { query: query.trim() })}</p>
      )}
      {!folded && !showsAll && found.length > SHOWN && (
        <button type="button" className="link-button folder-home-more" onClick={() => setShowsAll(true)}>
          {t("conversations.folderHome.earlier", { count: found.length - SHOWN })}
        </button>
      )}
    </section>
  );
}
