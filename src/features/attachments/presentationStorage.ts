import { invoke } from "@tauri-apps/api/core";

// The file goes as the raw request body, so megabytes don't travel through JSON as arrays of numbers
export const readPresentation = (bytes: Uint8Array) => invoke<string>("read_presentation", bytes);
