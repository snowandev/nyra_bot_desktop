import { Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";
import { fileTypeOf } from "./folderListing";
import type { FolderOverview } from "./folderStorage";

type Props = {
  files: FolderOverview["files"];
  // The title of each conversation, to say where a file comes from
  titleOf: (conversationId: string) => string | undefined;
  // Opens it in the viewer, as in the chat
  onOpen: (file: FolderOverview["files"][number]) => void;
};

const SHOWN = 5;

// The files attached in the folder's conversations, each saying where it comes from
export function FolderFiles({ files, titleOf, onOpen }: Props) {
  const { t } = useTranslation();
  return (
    <section className="folder-home-card" aria-labelledby="folder-files-title">
      <h2 id="folder-files-title">
        <Paperclip size={15} strokeWidth={2} aria-hidden="true" />
        {t("conversations.folderHome.files")}
        <span className="folder-home-section-count">{files.length}</span>
      </h2>
      {files.length === 0 ? (
        <p>{t("conversations.folderHome.noFiles")}</p>
      ) : (
        <>
          <p>{t("conversations.folderHome.filesFrom")}</p>
          <ul className="folder-home-files">
            {files.slice(0, SHOWN).map((file) => {
              const type = fileTypeOf(file);
              const from = titleOf(file.conversationId);
              return (
                <li key={`${file.conversationId}:${file.id}`}>
                  <button
                    type="button"
                    className="folder-home-file"
                    title={t("conversations.folderHome.openFile", { name: file.name })}
                    onClick={() => onOpen(file)}
                  >
                    <span className="folder-home-file-icon" aria-hidden="true">
                      <type.icon size={15} strokeWidth={2} />
                    </span>
                    <span className="folder-home-file-text">
                      <b>{file.name}</b>
                      <span>
                        {from ? t("conversations.folderHome.fileFrom", { type: type.label, title: from }) : type.label}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {files.length > SHOWN && (
            <p className="folder-home-note">{t("conversations.folderHome.moreFiles", { count: files.length - SHOWN })}</p>
          )}
        </>
      )}
    </section>
  );
}
