import { commandTokens, STARTS_COMMAND } from "./commandSyntax";

// Commands that only read, safe to approve in a group without opening each one. An allow-list by the shell's own
// words: anything not known to only read (a program, a test run, an install) is approved from its own card.

type Check = (args: string[]) => boolean;

const any: Check = () => true;
const without =
  (forbidden: RegExp): Check =>
  (args) =>
    !args.some((arg) => forbidden.test(arg));
const onlyOptions =
  (allowed: RegExp): Check =>
  (args) =>
    args.every((arg) => allowed.test(arg));

// Maps, not objects: a word like "constructor" must not find something
const GIT = new Map<string, Check>([
  ["status", any],
  ["diff", without(/^--(output|ext-diff)\b/)],
  ["log", without(/^--(output|ext-diff)\b/)],
  ["show", without(/^--(output|ext-diff)\b/)],
  ["ls-files", any],
  ["rev-parse", any],
  ["blame", any],
  // With a name they create or delete one
  ["branch", onlyOptions(/^(-a|-r|-v|-vv|--all|--remotes|--verbose|--list|--show-current)$/)],
  ["remote", onlyOptions(/^(-v|--verbose)$/)],
]);

const PROGRAMS = new Map<string, Check>([
  ...["ls", "dir", "pwd", "cd", "cat", "type", "head", "tail", "wc", "grep", "echo", "which", "where"].map(
    (name) => [name, any] as const,
  ),
  ...["file", "stat", "du", "df", "cut", "diff"].map((name) => [name, any] as const),
  ...["get-childitem", "gci", "get-content", "gc", "get-location", "select-string", "get-command", "write-output"].map(
    (name) => [name, any] as const,
  ),
  ["tree", without(/^-o$/)],
  ["sort", without(/^(-[a-zA-Z]*o|--output)/)],
  // --pre runs a program on every file it searches
  ["rg", without(/^--pre\b/)],
  ["find", without(/^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/)],
  // Options before the subcommand (-c, -C) could change what it runs
  ["git", ([subcommand = "", ...args]) => GIT.get(subcommand)?.(args) ?? false],
]);

const DISCARDS = /^(\/dev\/null|nul)$/i;
const unquoted = (word: string) => word.replace(/^(["'])(.*)\1$/, "$2");

// Each command of the line, as the words the shell passes to it, or null if the line has something a word-by-word
// reading can't vouch for: a line break, a command inside another ($(…), `…`, <(…)), a variable, an environment
// assignment or output written to a file
function commandsOf(line: string): string[][] | null {
  if (/[\r\n`]|[$<>]\(|%\w+%/.test(line)) return null;
  const commands: string[][] = [];
  let current: string[] | null = null;
  let redirected = false;
  for (const token of commandTokens(line)) {
    if (token.kind === "comment" || (token.kind === "text" && !token.text.trim())) continue;
    if (token.kind === "variable") return null;
    if (token.kind === "operator") {
      if (STARTS_COMMAND.has(token.text)) current = null;
      else if ([">", ">>", "2>"].includes(token.text)) redirected = true;
      continue;
    }
    if (redirected) {
      if (!DISCARDS.test(unquoted(token.text))) return null;
      redirected = false;
      continue;
    }
    if (!current) {
      // A quoted program or VAR=value before it: the program isn't where it seems
      if (token.kind !== "program") return null;
      current = [];
      commands.push(current);
    }
    current.push(unquoted(token.text));
  }
  return redirected ? null : commands;
}

export function isReadOnlyCommand(line: string) {
  const commands = commandsOf(line.trim());
  if (!commands?.length) return false;
  return commands.every(([program, ...args]) => PROGRAMS.get(program.toLowerCase())?.(args) ?? false);
}
