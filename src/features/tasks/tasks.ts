import type { Message, ReplyTask, ReplyTasks, TaskActivity } from "@/shared/types";
import { settledRun } from "@/features/terminal/commandTools";
import { tagged } from "@/features/chat/reply/replyTags";
import { asAttribute, neutralizeAppTags } from "@/features/chat/reply/appTags";
import type { WorkspaceStep } from "@/features/workspace/workspaceTools";

// A reply can split its work into tasks that run at the same time, each in a clean context of its own with the same
// tools, and answer from their reports once they all end. The model decides when, in any language; the app only
// reads the lines of its tag.

// Enough for a request with many independent parts; more would mostly wait in the model's queue
export const MAX_TASKS = 10;

// Words a report may take in the turn that brings them all back; the task is asked for less
const REPORT_WORDS = 400;
// Share of the model's context the reports may fill together, so the answer still has room
const REPORTS_SHARE = 0.4;
const MIN_REPORT_TOKENS = 400;
const CHARS_PER_TOKEN = 3;

// In the system message while the reply can use tasks; in English, which models follow best
export function tasksPrompt(skillNames: string[]) {
  const withSkill =
    skillNames.length > 0
      ? " To have a task follow one of the user's skills, start its line with the skill's name and a colon."
      : "";
  return [
    "You can split the work into tasks that run at the same time, each in a clean context of its own with the tools " +
      "you have here (the folder, web search, commands), and then answer from their reports. Use them only when the " +
      "user's request has several independent parts that each need real work, such as checking a project for " +
      "several kinds of problems, or applying several skills to the same material. Don't use them for a simple " +
      "question, for steps that depend on each other, or to change files: tasks only look and report. To use them, " +
      "reply with only this:",
    tagged("tasks", "\nwhat the first task must do\nwhat the second task must do\n"),
    `One task per line, at most ${MAX_TASKS}.${withSkill} Each task sees only the user's message and its own line, ` +
      "not this conversation, so write each line so it stands alone. When they all end you get their reports and " +
      "write the answer.",
  ].join("\n");
}

export type TaskAsked = { instruction: string; skill?: string };

// The tag's lines: a list marker is dropped, and a line that starts with the name of one of the user's skills and a
// colon follows that skill
export function tasksOf(value: string, skillNames: string[]): TaskAsked[] {
  return value
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
    .map((line) => {
      const named = line.match(/^([a-z0-9-]{1,64})\s*:\s*(.+)$/i);
      const skill = named && skillNames.find((name) => name === named[1].toLowerCase());
      return skill && named ? { skill, instruction: named[2].trim() } : { instruction: line };
    })
    .slice(0, MAX_TASKS);
}

// The one message a task gets: the user's, its line, and how to end. Attachments of the user's message go with it.
export function taskMessage(userMessage: Message, task: TaskAsked, skillText: string | null): Message {
  const instructions = [
    "<app-instructions>",
    "Nyra runs several tasks at the same time for the user's message above, and you are one of them. Your task: " +
      `${neutralizeAppTags(task.instruction)}`,
    "Do only this task, with the tools you have. You only look and report: don't propose changes to files, don't " +
      "make commits and don't ask the user anything. When you are done, write your report: what you found, the most " +
      "important first, with the files, lines or sources it rests on, and what you couldn't check. Report only what " +
      "you read in this task (a file, a command's output, a web page): never versions, CVE numbers or other facts " +
      "from memory presented as findings. If you couldn't read something, say so instead of guessing what it holds. " +
      `Keep it under ${REPORT_WORDS} words, and write it in the language of the user's message.`,
    "</app-instructions>",
  ];
  const content = [
    `<user-message>\n${neutralizeAppTags(userMessage.content)}\n</user-message>`,
    skillText,
    instructions.join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { ...userMessage, role: "user", content };
}

function outcomeOf(task: ReplyTask) {
  if (task.state === "done") return 'result="done"';
  if (task.state === "stopped") return 'result="stopped by the user"';
  return `result="failed: ${asAttribute(task.error ?? "unknown error")}"`;
}

// What a report may take: shared out of the context the model has
function reportChars(count: number, contextWindow: number | undefined) {
  const tokens = Math.max(MIN_REPORT_TOKENS, Math.floor(((contextWindow ?? 8192) * REPORTS_SHARE) / Math.max(1, count)));
  return tokens * CHARS_PER_TOKEN;
}

// The turn that brings every report back, each cut to its share of the context
export function taskResults(tasks: ReplyTask[], contextWindow: number | undefined): Message {
  const limit = reportChars(tasks.length, contextWindow);
  const blocks = tasks.map((task) => {
    const skill = task.skill ? ` skill="${asAttribute(task.skill)}"` : "";
    const report = task.report?.trim() ?? "";
    const text = report.length > limit ? `${report.slice(0, limit)}\n[Cut here: the rest of this report didn't fit]` : report;
    return (
      `<task n="${task.n}"${skill} instruction="${asAttribute(task.instruction)}" ${outcomeOf(task)}>\n` +
      `${neutralizeAppTags(text)}\n</task>`
    );
  });
  return {
    role: "user",
    content:
      `<task-results>\n${blocks.join("\n")}\n</task-results>\n<app-instructions>\nAll the tasks ended. Answer the ` +
      "user's message now from their reports: bring together what they found, the most important first, without " +
      "repeating what several of them say, and say which tasks failed or were stopped. Keep to what the reports " +
      "found and where: don't add versions, CVE numbers or facts that aren't in them, and say plainly what couldn't " +
      "be checked. You can't ask for tasks again in this reply.\n</app-instructions>",
  };
}

// With the second attempt of a task whose first ended without a report
export const TASK_AGAIN_NOTE =
  "<app-instructions>\nAn earlier attempt at this task ended without writing its report. Once you have what you " +
  "need, write the report as your answer, outside any tag and not only in your reasoning.\n</app-instructions>";

// The user chose an answer without tasks
export const TASKS_DECLINED: Message = {
  role: "user",
  content:
    "<app-instructions>\nThe user chose an answer without tasks. Answer their message now with the tools you have, " +
    "without asking for tasks again.\n</app-instructions>",
};

// The tag held no task
export const NO_TASKS: Message = {
  role: "user",
  content:
    `<app-instructions>\nThat tag held no task. Write one task per line inside ${tagged("tasks", "…")}, or answer ` +
    "the user's message without tasks.\n</app-instructions>",
};

// The latest step of a task's look at the folder, as its row shows it
export function activityOfSteps(steps: WorkspaceStep[]): TaskActivity | undefined {
  for (const step of [...steps].reverse()) {
    if (step.kind === "read") return { kind: "read", path: step.path };
    if (step.kind === "list" || step.kind === "outline") return { kind: step.kind, path: step.folder };
    if (step.kind === "grep" || step.kind === "find") return { kind: step.kind, query: step.query };
    if (step.kind === "command") return { kind: "command", command: step.command };
  }
  return undefined;
}

// Tasks of a reply that ended or stopped: none is left waiting or working, nor any of their commands. Also those
// stored as running by a Nyra that quit meanwhile.
export function settledTasks(tasks: ReplyTasks): ReplyTasks {
  const unfinished = (task: ReplyTask) => task.state === "waiting" || task.state === "retrying" || task.state === "working";
  return {
    ...tasks,
    state: tasks.state === "proposed" ? "declined" : tasks.state === "running" ? "ended" : tasks.state,
    list: tasks.list.map((task) => ({
      ...task,
      ...(unfinished(task) && { state: "stopped" as const, activity: undefined }),
      ...(task.commands && { commands: task.commands.map(settledRun) }),
    })),
  };
}
