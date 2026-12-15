import { Plus } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { folderColorProps, isOwnColor } from "./folderColor";
import { FOLDER_COLORS, type FolderColor } from "./folderStorage";

// Only loaded when the user opens it
const HexColorPicker = lazy(() => import("react-colorful").then((m) => ({ default: m.HexColorPicker })));
const HexColorInput = lazy(() => import("react-colorful").then((m) => ({ default: m.HexColorInput })));

type Props = {
  color: FolderColor | null;
  onColor: (color: FolderColor | null) => void;
  // Closes the menu they are in, once a color is chosen
  close: () => void;
};

// What a new own color starts from: the folder's own if it has one, else a blue that reads on both themes
const START = "#3a7bd5";

// A folder's colors in its menu: Nyra's six and the user's own, chosen with a picker that opens in the same menu
export function FolderColors({ color, onColor, close }: Props) {
  const { t } = useTranslation();
  const [isPicking, setIsPicking] = useState(false);
  const [draft, setDraft] = useState<string>(isOwnColor(color) ? color : START);
  // Violet is Nyra's own: choosing it is the same as no color
  const current = color ?? "violet";
  const own = isOwnColor(color) ? color : null;

  function choose(next: FolderColor | null) {
    close();
    onColor(next);
  }

  return (
    <div role="group" aria-label={t("conversations.folder.color")} className="folder-colors">
      <span className="folder-colors-label" aria-hidden="true">
        {t("conversations.folder.color")}
      </span>
      <div className="folder-colors-row">
        {FOLDER_COLORS.map((option) => (
          <button
            key={option}
            type="button"
            role="menuitemradio"
            aria-checked={option === current}
            aria-label={t(`conversations.folder.colors.${option}`)}
            title={t(`conversations.folder.colors.${option}`)}
            {...folderColorProps(option, "folder-color-swatch")}
            onClick={() => choose(option === "violet" ? null : option)}
          />
        ))}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={!!own}
          aria-expanded={isPicking}
          aria-label={t("conversations.folder.ownColor")}
          title={t("conversations.folder.ownColor")}
          {...folderColorProps(own, own ? "folder-color-swatch" : "folder-color-swatch is-picker")}
          onClick={() => setIsPicking((open) => !open)}
        >
          {!own && <Plus size={13} strokeWidth={2.4} aria-hidden="true" />}
        </button>
      </div>
      {isPicking && (
        // The picker's sliders move with the arrow keys, which the menu would otherwise take to move between items
        <div className="folder-color-picker" onKeyDown={(e) => e.stopPropagation()}>
          <Suspense fallback={<div className="folder-color-picker-loading" />}>
            <HexColorPicker color={draft} onChange={setDraft} />
            <div className="folder-color-picker-row">
              <span className="folder-color-picker-preview" style={{ background: draft }} aria-hidden="true" />
              <label className="folder-color-picker-hex">
                <span className="visually-hidden">{t("conversations.folder.hexLabel")}</span>
                <HexColorInput color={draft} onChange={setDraft} prefixed />
              </label>
              <button type="button" className="primary-button small" onClick={() => choose(draft.toLowerCase() as FolderColor)}>
                {t("conversations.folder.useColor")}
              </button>
            </div>
          </Suspense>
        </div>
      )}
    </div>
  );
}
