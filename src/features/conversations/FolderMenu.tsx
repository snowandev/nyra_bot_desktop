import { Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ActionMenu } from "@/shared/ui/ActionMenu";
import { FolderColors } from "./FolderColors";
import type { FolderColor } from "./folderStorage";

type Props = {
  name: string;
  color: FolderColor | null;
  onColor: (color: FolderColor | null) => void;
  onRename: () => void;
  onDelete: () => void;
};

export function FolderMenu({ name, color, onColor, onRename, onDelete }: Props) {
  const { t } = useTranslation();
  return (
    <ActionMenu
      label={t("conversations.folder.optionsOf", { name })}
      className="folder-menu"
      top={(close) => <FolderColors color={color} onColor={onColor} close={close} />}
      items={[
        { icon: Pencil, label: t("conversations.folder.rename"), onSelect: onRename, separated: true },
        { icon: Trash2, label: t("conversations.folder.delete"), onSelect: onDelete, danger: true },
      ]}
    />
  );
}
