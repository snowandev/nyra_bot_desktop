import { invoke } from "@tauri-apps/api/core";

// The file goes as the raw request body, so megabytes don't travel through JSON as arrays of numbers
export const readPresentation = (bytes: Uint8Array) => invoke<string>("read_presentation", bytes);

// The bytes go as the raw request body and the suggested name in a header, like a PDF; false when the user closes
// the save dialog
export const savePresentation = (filename: string, pptx: Uint8Array) =>
  invoke<boolean>("save_presentation", pptx, { headers: { "x-filename": filename } });
