import type { PresentationLook, Slide, SlideBlock } from "./presentations";

// What the chat's thumbnails and the .pptx share: which color each text takes and how big the body text is, so the
// preview looks like the file

// sRGB luminance of a hex color, 0 (black) to 1 (white)
function luminance(hex: string) {
  const channel = (i: number) => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// The color asked for when it reads on that background; else black or white, whichever reads better
export function readable(color: string, background: string) {
  if (contrast(color, background) >= 4.5) return color;
  return contrast("000000", background) >= contrast("FFFFFF", background) ? "000000" : "FFFFFF";
}

// The colors of each kind of slide
export function colorsOf(slide: Slide, look: PresentationLook) {
  if (slide.layout === "cover") {
    return { background: look.dark, title: readable(look.background, look.dark), text: readable(look.background, look.dark), bar: look.accent };
  }
  if (slide.layout === "section") {
    return { background: look.accent, title: readable(look.background, look.accent), text: readable(look.background, look.accent), bar: look.dark };
  }
  return { background: look.background, title: readable(look.dark, look.background), text: readable(look.dark, look.background), bar: look.accent };
}

// Lines of text a slide's body has, counting wrapped bullets roughly, to choose a size that fits
export function bodyLines(blocks: SlideBlock[], charsPerLine: number) {
  const wrapped = (text: string) => Math.max(1, Math.ceil(text.length / charsPerLine));
  return blocks.reduce((sum, block) => {
    if (block.kind === "bullets") return sum + block.items.reduce((n, item) => n + wrapped(item.runs.map((r) => r.text).join("")), 0);
    if (block.kind === "paragraph") return sum + wrapped(block.runs.map((r) => r.text).join(""));
    return sum;
  }, 0);
}

// Points for the body text: big while it is short, smaller as it grows, never too small to read from a seat
export function bodySize(lines: number) {
  if (lines <= 5) return 24;
  if (lines <= 8) return 20;
  if (lines <= 12) return 16;
  return 14;
}

export const isVisual = (block: SlideBlock) => block.kind === "table" || block.kind === "image";
