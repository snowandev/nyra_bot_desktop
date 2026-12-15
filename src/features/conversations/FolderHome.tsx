import { ArrowRight, Clock, CornerDownRight, Folder, FolderOpen, LoaderCircle, MessageSquare, Paperclip, Sparkles } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useNow } from "@/shared/hooks/useNow";
import { useTranslation } from "react-i18next";
import type { SendOptions } from "@/features/chat/reply/useChat";
import { Composer } from "@/features/chat/Composer";
import { useNewConversationComposer } from "@/features/chat/useNewConversationComposer";
import { errorMessage } from "@/shared/lib/errors";
import { focusComposer } from "@/shared/lib/whenRendered";
import type { Attachment, Conversation, Model, WorkspaceFolder } from "@/shared/types";
import { BrandIcon } from "@/shared/ui/BrandIcon";
import { Disclaimer } from "@/shared/ui/Disclaimer";
import { LazyAttachmentViewer } from "@/features/attachments/LazyAttachmentViewer";
import { loadStoredAttachment } from "@/features/attachments/storedAttachment";
import { folderColorProps } from "./folderColor";
import { FolderConversations } from "./FolderConversations";
import { FolderDeleteConfirm } from "./FolderDeleteConfirm";
import { FolderFiles } from "./FolderFiles";
import { folderRows, whenLabel } from "./folderListing";
import { FolderMenu } from "./FolderMenu";
import { FolderNameEditor } from "./FolderNameEditor";
import type { Folder as FolderData, FolderColor, FolderOverview } from "./folderStorage";
import { useFolderOverview } from "./useFolderOverview";

type Props = {
  folder: FolderData;
  // Every folder, so a new name doesn't clash with another's
  folders: FolderData[];
  // The folder's conversations, as the sidebar lists them: the most recent first
  conversations: Conversation[];
  models: Model[];
  selectedModelId: string;
  onSelectModel: (id: string) => void;
  onSend: (text: string, attachments: Attachment[], references: string[], options: SendOptions) => void;
  onOpenConversation: (id: string) => void;
  // These reject with the reason, shown where the user acted
  onRename: (name: string) => Promise<void>;
  onColor: (color: FolderColor | null) => Promise<void>;
  onDelete: () => void;
  onOpenSettings: () => void;
  onManageSkills: () => void;
  onOpenFeatureSettings: () => void;
  // Off while Settings cover the screen
  shortcutsEnabled: boolean;
  // Nyra is answering or summarizing: a new message waits until it ends. answering: the conversation it answers in
  isBusy: boolean;
  answering: { id: string; title: string } | null;
  // A notice above the composer, like the one when there are no models yet
  aboveComposer?: ReactNode;
};

// Ideas for an empty folder: they fill the composer, so the user adjusts them before sending. Their text is in the
// catalog, under conversations.folderHome.ideas.
const IDEAS = ["about", "summary", "questions"] as const;

// A sidebar folder's home: the folder drawn as one, with the composer inside it, so what is written stays there. Below,
// its conversations and the files attached in them.
export function FolderHome(props: Props) {
  const { folder, folders, conversations, models, selectedModelId, onSelectModel, onSend, onOpenConversation } = props;
  const { onRename, onColor, onDelete, onOpenSettings, onManageSkills, onOpenFeatureSettings } = props;
  const { shortcutsEnabled, isBusy, answering, aboveComposer } = props;
  const { t } = useTranslation();
  // Chosen before the first message, for the new conversation, as on the welcome screen
  const [workspace, setWorkspace] = useState<WorkspaceFolder | null>(null);
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const [error, setError] = useState<string | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  // What the dates count from, moved each minute so "hace 5 min" stays true while the home is open
  const now = useNow(60_000);
  // Read again when a conversation comes, goes, changes title or ends a reply
  const overview = useFolderOverview(
    folder.id,
    `${conversations.map((c) => `${c.id}:${c.title}`).join("|")}|${answering?.id ?? ""}`,
  );
  const rows = folderRows(conversations, overview, now);
  const files = overview?.files ?? [];
  const titleOf = (id: string) => conversations.find((c) => c.id === id)?.title;
  const color = folder.color ?? null;

  // The new conversation goes inside the folder
  const { invokedSkill, setDraft, composerProps } = useNewConversationComposer({
    draftKey: `folder:${folder.id}`,
    onSend,
    sendOptions: () => ({ workspace: workspace ?? undefined, folderId: folder.id }),
    canWriteGuide: !!workspace,
    isBusy,
  });

  const fail = (e: unknown) => setError(errorMessage(e));

  // A file of one of its conversations, whole from the database, in the viewer the chat uses
  const [openedFile, setOpenedFile] = useState<{ attachment: Attachment; conversationId: string } | null>(null);
  function openFile(file: FolderOverview["files"][number]) {
    setError(null);
    loadStoredAttachment(file.conversationId, file.id)
      .then((attachment) => {
        if (attachment) setOpenedFile({ attachment, conversationId: file.conversationId });
        else setError(t("conversations.folderHome.fileGone", { name: file.name }));
      })
      .catch(fail);
  }

  const heading =
    mode === "rename" ? (
      <FolderNameEditor
        mode="rename"
        initialName={folder.name}
        folders={folders}
        folderId={folder.id}
        onSave={async (name) => {
          await onRename(name);
          setMode("view");
        }}
        onCancel={() => setMode("view")}
      />
    ) : mode === "delete" ? (
      <FolderDeleteConfirm
        name={folder.name}
        conversationCount={conversations.length}
        onCancel={() => setMode("view")}
        onConfirm={onDelete}
      />
    ) : (
      <div className="folder-home-heading">
        <h1>{folder.name}</h1>
        <p className="folder-home-meta">
          <span>
            <MessageSquare size={14} strokeWidth={2} aria-hidden="true" />
            {conversations.length === 0
              ? t("conversations.folderHome.none")
              : t("conversations.folderHome.count", { count: conversations.length })}
          </span>
          {rows.length > 0 ? (
            <span>
              <Clock size={14} strokeWidth={2} aria-hidden="true" />
              {t("conversations.folderHome.latest", { when: whenLabel(rows[0].updatedAt, now) })}
            </span>
          ) : (
            <span>
              <Sparkles size={14} strokeWidth={2} aria-hidden="true" />
              {t("conversations.folderHome.justCreated")}
            </span>
          )}
          {files.length > 0 && (
            <span>
              <Paperclip size={14} strokeWidth={2} aria-hidden="true" />
              {t("conversations.folderHome.fileCount", { count: files.length })}
            </span>
          )}
        </p>
      </div>
    );

  return (
    <main className="main" ref={mainRef}>
      <div {...folderColorProps(color, "folder-home")}>
        <div className="folder-home-column">
          <span className="folder-home-tab" aria-hidden="true">
            <FolderOpen size={14} strokeWidth={2.2} />
            {t("conversations.folderHome.tab")}
          </span>
          <section className="folder-home-cover" aria-label={folder.name}>
            <div className="folder-home-cover-head">
              {heading}
              {mode === "view" && (
                <FolderMenu
                  name={folder.name}
                  color={color}
                  onColor={(next) => {
                    setError(null);
                    onColor(next).catch(fail);
                  }}
                  onRename={() => {
                    setError(null);
                    setMode("rename");
                  }}
                  onDelete={() => {
                    setError(null);
                    // An empty folder goes without asking: nothing is lost
                    if (conversations.length === 0) onDelete();
                    else setMode("delete");
                  }}
                />
              )}
            </div>
            {error && (
              <p className="folder-home-error" role="alert">
                {error}
              </p>
            )}

            {aboveComposer}
            {answering && (
              <div className="folder-home-busy" role="status">
                <LoaderCircle size={15} strokeWidth={2} className="spin" aria-hidden="true" />
                <p>{t("conversations.folderHome.busy", { title: answering.title })}</p>
                <button type="button" className="link-button" onClick={() => onOpenConversation(answering.id)}>
                  {t("conversations.folderHome.seeIt")}
                  <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            )}
            <Composer
              {...composerProps}
              models={models}
              selectedModelId={selectedModelId}
              onSelectModel={onSelectModel}
              variant="welcome"
              placeholder={
                invokedSkill.skill
                  ? undefined
                  : t(
                      conversations.length > 0
                        ? "conversations.folderHome.placeholder"
                        : "conversations.folderHome.placeholderFirst",
                    )
              }
              isLocked={isBusy}
              onOpenSettings={onOpenSettings}
              dropZoneRef={mainRef}
              onManageSkills={onManageSkills}
              onOpenFeatureSettings={onOpenFeatureSettings}
              workspace={{ folder: workspace, isPrivate: false, onChange: setWorkspace }}
              shortcutsEnabled={shortcutsEnabled}
            />
            <p className="folder-home-destination">
              <Folder size={14} strokeWidth={2} aria-hidden="true" />
              <span>{t("conversations.folderHome.savedIn")}</span>
              <b>{folder.name}</b>
            </p>
          </section>

          <div className="folder-home-columns">
            {rows.length > 0 ? (
              <FolderConversations rows={rows} now={now} busyId={answering?.id ?? null} onOpen={onOpenConversation} />
            ) : (
              <section className="folder-home-empty" aria-labelledby="folder-empty-title">
                <span className="folder-home-empty-art" aria-hidden="true">
                  <FolderOpen size={56} strokeWidth={1.4} className="folder-home-empty-folder" />
                  <BrandIcon size={22} gradient />
                </span>
                <h2 id="folder-empty-title">{t("conversations.folderHome.emptyTitle", { name: folder.name })}</h2>
                <p>{t("conversations.folderHome.emptyText")}</p>
                <div className="folder-home-ideas" role="group" aria-label={t("conversations.folderHome.ideasLabel")}>
                  {IDEAS.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => {
                        setDraft(t(`conversations.folderHome.ideas.${idea}`));
                        focusComposer();
                      }}
                    >
                      <CornerDownRight size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{t(`conversations.folderHome.ideas.${idea}`)}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            <aside className="folder-home-drawer" aria-label={t("conversations.folderHome.files")}>
              <FolderFiles files={files} titleOf={titleOf} onOpen={openFile} />
            </aside>
          </div>
        </div>
      </div>
      <Disclaimer />
      {openedFile && (
        <LazyAttachmentViewer
          attachment={openedFile.attachment}
          onClose={() => setOpenedFile(null)}
          // Where it was attached, one click away
          actions={
            <button
              type="button"
              className="outline-button small"
              onClick={() => onOpenConversation(openedFile.conversationId)}
            >
              <MessageSquare size={14} strokeWidth={2} aria-hidden="true" />
              {t("conversations.folderHome.inConversation")}
            </button>
          }
        />
      )}
    </main>
  );
}
