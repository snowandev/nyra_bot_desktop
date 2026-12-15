import { ArrowRight, ChevronRight, Folder, FolderOpen } from "lucide-react";
import { type HTMLAttributes, type ReactNode, useId } from "react";
import { Trans, useTranslation } from "react-i18next";
import type { Folder as FolderData, FolderColor } from "./folderStorage";
import { folderColorProps } from "./folderColor";
import { FolderMenu } from "./FolderMenu";

type Props = {
  folder: FolderData;
  // All its conversations, as its count says; children are only the most recent of them
  count: number;
  // Those left out of the list, which its home shows
  more: number;
  isOpen: boolean;
  onToggle: () => void;
  // Its name opens its home: a new conversation inside it, and all the ones it holds
  onOpen: () => void;
  // Its home is on screen
  isCurrent: boolean;
  // The open conversation is one of its own
  holdsActive: boolean;
  onRename: () => void;
  onColor: (color: FolderColor | null) => void;
  onDelete: () => void;
  isDropTarget: boolean;
  dropZone: HTMLAttributes<HTMLDivElement>;
  children: ReactNode;
};

// A folder in the sidebar: three parts with three jobs. The arrow folds its list, the name opens its home, and "⋯"
// its menu, which takes the count's place on hover. With its home open the whole row takes the folder's color.
export function FolderSection(props: Props) {
  const { folder, count, more, isOpen, onToggle, onOpen, isCurrent, holdsActive } = props;
  const { onRename, onColor, onDelete, isDropTarget, dropZone, children } = props;
  const { t } = useTranslation();
  const listId = useId();
  const Icon = isCurrent || holdsActive ? FolderOpen : Folder;
  const color = folder.color ?? null;
  const state = [isCurrent && "is-current", isDropTarget && "is-drop-target"].filter(Boolean).join(" ");
  const colorProps = folderColorProps(color, `sidebar-folder ${state}`);

  return (
    <div {...colorProps} {...dropZone}>
      <div className="sidebar-folder-row">
        <button
          type="button"
          className="sidebar-folder-arrow"
          aria-expanded={isOpen}
          aria-controls={listId}
          aria-label={t(isOpen ? "conversations.folder.fold" : "conversations.folder.unfold", { name: folder.name })}
          title={t(isOpen ? "conversations.folder.fold" : "conversations.folder.unfold", { name: folder.name })}
          onClick={onToggle}
        >
          <ChevronRight size={14} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className="sidebar-folder-name"
          aria-current={isCurrent ? "page" : undefined}
          title={t("conversations.folder.openHome", { name: folder.name })}
          onClick={onOpen}
        >
          <Icon size={15} strokeWidth={2} className="sidebar-folder-icon" />
          <span className="sidebar-folder-title">{folder.name}</span>
          {isDropTarget ? (
            <span className="sidebar-section-drop">{t("conversations.folder.moveHere")}</span>
          ) : isCurrent ? (
            <span className="sidebar-folder-home">{t("conversations.folder.home")}</span>
          ) : (
            <span className="sidebar-folder-count" aria-label={t("conversations.folderHome.count", { count })}>
              {count}
            </span>
          )}
        </button>
        <FolderMenu name={folder.name} color={color} onColor={onColor} onRename={onRename} onDelete={onDelete} />
      </div>
      {isOpen && (
        <div id={listId} role="group" aria-label={folder.name} className="sidebar-folder-list">
          {count > 0 ? (
            children
          ) : (
            <p className="folder-empty">
              <Trans i18nKey="conversations.folder.empty" components={{ strong: <strong /> }} />
            </p>
          )}
          {more > 0 && (
            <button type="button" className="sidebar-folder-more" onClick={onOpen}>
              <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
              {t("conversations.folder.seeAll", { count })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
