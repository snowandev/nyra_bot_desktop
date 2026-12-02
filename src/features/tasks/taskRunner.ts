import type { CommandRun, Message, ReplyTask, ReplyTasks, TaskActivity } from "@/shared/types";
import { errorMessage } from "@/shared/lib/errors";
import { i18n } from "@/shared/i18n/i18n";
import { RateLimitError } from "@/providers/http";
import { NO_TASKS, TASKS_DECLINED, taskResults, tasksOf } from "./tasks";
import { trackTask, untrackTask, waitForConsent } from "./taskControl";

// How a task tells its row what it does
export type TaskHooks = {
  // Something arrived from the model: the task left its queue
  onStart: () => void;
  onActivity: (activity: TaskActivity) => void;
  onCommands: (change: (runs: CommandRun[]) => CommandRun[]) => void;
};

// A provider that refuses for asking too often is asked again, after what it said to wait or these
const RETRY_AFTER_MS = [5000, 15000, 30000];
const MAX_RETRY_WAIT_MS = 60000;

type Options = {
  // The skills a task may follow, by name
  skillNames: string[];
  // A paid API: the user lets them run first
  needsConsent: boolean;
  contextWindow: number | undefined;
  signal: AbortSignal;
  // Where the card goes: the reply's text so far
  at: () => number;
  write: (change: (tasks: ReplyTasks | undefined) => ReplyTasks | undefined) => void;
  // One task's own reply, in its clean context; resolves with its report. again: an earlier attempt ended without one
  work: (task: ReplyTask, hooks: TaskHooks, signal: AbortSignal, again: boolean) => Promise<string>;
  // Injected in tests
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

function sleepFor(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

// <nyra-tasks>: every task starts at once, and the model or its provider decides how many it works on together. The
// reply waits for them all and gets their reports. Once per reply.
export function taskTools(options: Options) {
  const { skillNames, needsConsent, contextWindow, signal, at, write, work } = options;
  const sleep = options.sleep ?? sleepFor;
  let used = false;
  let tasksId = "";

  const writeTasks = (change: (tasks: ReplyTasks) => ReplyTasks) =>
    write((current) => (current && current.id === tasksId ? change(current) : current));
  const writeTask = (id: string, change: Partial<ReplyTask>) =>
    writeTasks((tasks) => ({ ...tasks, list: tasks.list.map((t) => (t.id === id ? { ...t, ...change } : t)) }));

  async function runTask(task: ReplyTask): Promise<ReplyTask> {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener("abort", stop);
    trackTask(task.id, controller);
    const startedAt = Date.now();
    let current: ReplyTask = { ...task, startedAt };
    const set = (change: Partial<ReplyTask>) => {
      current = { ...current, ...change };
      writeTask(task.id, change);
    };
    const finish = (change: Partial<ReplyTask>) => {
      set({ ...change, activity: undefined, durationMs: Date.now() - startedAt });
      return current;
    };
    set({ startedAt });
    try {
      let waits = 0;
      // A thinking model may leave everything in its reasoning and write no answer: once, it does the task again
      let triedAgain = false;
      for (;;) {
        let started = false;
        const hooks: TaskHooks = {
          onStart: () => {
            if (started) return;
            started = true;
            set({ state: "working" });
          },
          onActivity: (activity) => set({ activity }),
          onCommands: (change) => set({ commands: change(current.commands ?? []) }),
        };
        try {
          const report = await work(current, hooks, controller.signal, triedAgain);
          if (controller.signal.aborted) return finish({ state: "stopped" });
          if (report.trim()) return finish({ state: "done", report: report.trim() });
          if (triedAgain) return finish({ state: "failed", error: i18n.t("tasks.noReport") });
          triedAgain = true;
          set({ state: "waiting", activity: undefined });
          continue;
        } catch (e) {
          if (controller.signal.aborted) return finish({ state: "stopped" });
          // Only before anything arrived: asked again, a task that had started would repeat itself
          if (e instanceof RateLimitError && !started && waits < RETRY_AFTER_MS.length) {
            set({ state: "retrying" });
            await sleep(Math.min(e.retryAfterMs ?? RETRY_AFTER_MS[waits], MAX_RETRY_WAIT_MS), controller.signal);
            waits++;
            if (controller.signal.aborted) return finish({ state: "stopped" });
            set({ state: "waiting" });
            continue;
          }
          return finish({ state: "failed", error: errorMessage(e) });
        }
      }
    } finally {
      signal.removeEventListener("abort", stop);
      untrackTask(task.id);
    }
  }

  return {
    canAsk: () => !used && !signal.aborted,
    // Whether the model split the work into tasks in this reply
    wasUsed: () => used,

    async run(value: string): Promise<Message> {
      used = true;
      const asked = tasksOf(value, skillNames);
      if (asked.length === 0) return NO_TASKS;
      tasksId = `tasks-${crypto.randomUUID()}`;
      const list: ReplyTask[] = asked.map((task, i) => ({
        id: `task-${crypto.randomUUID()}`,
        n: i + 1,
        instruction: task.instruction,
        ...(task.skill && { skill: task.skill }),
        state: "waiting",
      }));
      write(() => ({ id: tasksId, at: at(), state: needsConsent ? "proposed" : "running", list }));
      if (needsConsent) {
        const allowed = await waitForConsent(tasksId, signal);
        if (!allowed) {
          writeTasks((tasks) => ({ ...tasks, state: "declined" }));
          return TASKS_DECLINED;
        }
        writeTasks((tasks) => ({ ...tasks, state: "running" }));
      }
      const ended = await Promise.all(list.map(runTask));
      writeTasks((tasks) => ({ ...tasks, state: "ended" }));
      return taskResults(ended, contextWindow);
    },
  };
}
