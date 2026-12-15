import type { CSSProperties } from "react";
import { contrast, hexDigitsOf, hexOf, hslOf, rgbOf } from "@/shared/lib/color";
import type { FolderColor } from "./folderStorage";

// A folder's own color, chosen in the picker: stored as "#rrggbb". The named ones have their shades in folders.css;
// this one gets them here, so its icon and its text read on either theme.

export const isOwnColor = (color: FolderColor | null | undefined): color is `#${string}` =>
  !!color && color.startsWith("#") && hexDigitsOf(color) !== null;

// The backgrounds a folder's color sits on in each theme (the sidebar, the page and a card, as theme.css has them):
// it has to read on the worst of them
const BACKGROUNDS = {
  dark: ["1D1A27", "24212F", "2C2839"],
  light: ["F2F0F8", "FBFAFF", "FFFFFF"],
};
// As much as body text asks for: the folder's color also writes words ("Inicio", "Ver las 9 en el inicio")
const MIN_CONTRAST = 4.5;
const STEP = 0.02;

// The color with the same hue and saturation, lighter in the dark theme or darker in the light one until it reads.
// A color that already reads stays as it is.
export function themeShade(hex: string, theme: keyof typeof BACKGROUNDS): string {
  const backgrounds = BACKGROUNDS[theme];
  const reads = (color: string) => backgrounds.every((background) => contrast(color, background) >= MIN_CONTRAST);
  const hsl = hslOf(hex.replace("#", ""));
  let shade = hexOf(hsl);
  for (let l = hsl.l; !reads(shade) && l >= 0 && l <= 1; l += theme === "dark" ? STEP : -STEP) {
    shade = hexOf({ ...hsl, l: Math.min(1, Math.max(0, l)) });
  }
  return shade;
}

// "1D7A4B" → "29, 122, 75", as the folder's CSS variables take it

// The class and, for an own color, the variables an element in the folder's color needs
export function folderColorProps(color: FolderColor | null | undefined, className: string) {
  if (!isOwnColor(color)) return { className: `${className} folder-color ${color ?? ""}`.trim() };
  return {
    className: `${className} folder-color own`,
    style: {
      "--folder-own-dark": rgbOf(themeShade(color, "dark")),
      "--folder-own-light": rgbOf(themeShade(color, "light")),
    } as CSSProperties,
  };
}
