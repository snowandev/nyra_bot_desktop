import { describe, expect, it } from "vitest";
import type { ReplyTask, ReplyTasks } from "@/shared/types";
import { RateLimitError } from "@/providers/http";
import { decideTasks, stopTask } from "./taskControl";
import { type TaskHooks, taskTools } from "./taskRunner";

type Work = (task: ReplyTask, hooks: TaskHooks, signal: AbortSignal, again: boolean) => Promise<string>;

function setup(work: Work, needsConsent = false) {
  let tasks: ReplyTasks | undefined;
  const waits: number[] = [];
  const tools = taskTools({
    skillNames: ["revisar-secretos"],
    needsConsent,
    contextWindow: 8192,
    signal: new AbortController().signal,
    at: () => 12,
    write: (change) => {
      tasks = change(tasks);
    },
    work,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  return { tools, waits, tasks: () => tasks };
}

const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("taskTools", () => {
  it("starts every task at once and answers with all their reports once they end", async () => {
    const started: string[] = [];
    const finishers: (() => void)[] = [];
    const { tools, tasks } = setup((task, hooks) => {
      started.push(task.instruction);
      hooks.onStart();
      return new Promise((resolve) => finishers.push(() => resolve(`Informe de ${task.instruction}`)));
    });
    expect(tools.canAsk()).toBe(true);
    const result = tools.run("revisar-secretos: Busca claves\nRevisa los permisos\nAudita dependencias");
    await nextTurn();
    // All three began before any ended
    expect(started).toEqual(["Busca claves", "Revisa los permisos", "Audita dependencias"]);
    expect(tasks()?.list.map((t) => t.state)).toEqual(["working", "working", "working"]);
    expect(tasks()?.at).toBe(12);
    finishers.forEach((finish) => finish());
    const message = await result;
    expect(message.content).toContain("Informe de Busca claves");
    expect(message.content).toContain('skill="revisar-secretos"');
    expect(tasks()?.state).toBe("ended");
    expect(tasks()?.list.every((t) => t.state === "done" && t.durationMs !== undefined)).toBe(true);
    expect(tools.canAsk()).toBe(false);
  });

  it("asks again after what the provider said to wait, only while nothing arrived", async () => {
    let calls = 0;
    const { tools, waits, tasks } = setup(async (_task, hooks) => {
      calls++;
      if (calls === 1) throw new RateLimitError("Demasiadas peticiones", 2000);
      if (calls === 2) throw new RateLimitError("Demasiadas peticiones");
      hooks.onStart();
      return "Listo";
    });
    await tools.run("Una sola tarea");
    expect(waits).toEqual([2000, 15000]);
    expect(tasks()?.list[0]).toMatchObject({ state: "done", report: "Listo" });

    const started = setup(async (_task, hooks) => {
      hooks.onStart();
      throw new RateLimitError("Demasiadas peticiones");
    });
    await started.tools.run("Otra");
    expect(started.waits).toEqual([]);
    expect(started.tasks()?.list[0]).toMatchObject({ state: "failed", error: "Demasiadas peticiones" });
  });

  it("stops one task while the others go on", async () => {
    const { tools, tasks } = setup(
      (task, _hooks, signal) =>
        new Promise((resolve) => {
          if (task.n === 1) signal.addEventListener("abort", () => resolve("a medias"));
          else setTimeout(() => resolve("Completo"), 5);
        }),
    );
    const result = tools.run("Larga\nCorta");
    await nextTurn();
    stopTask(tasks()?.list[0].id ?? "");
    await result;
    expect(tasks()?.list.map((t) => t.state)).toEqual(["stopped", "done"]);
  });

  it("with a paid API, waits for the user and answers without tasks when they decline", async () => {
    let ran = false;
    const { tools, tasks } = setup(async () => {
      ran = true;
      return "x";
    }, true);
    const result = tools.run("Una\nDos");
    await nextTurn();
    expect(tasks()?.state).toBe("proposed");
    decideTasks(tasks()?.id ?? "", false);
    expect((await result).content).toContain("without tasks");
    expect(ran).toBe(false);
    expect(tasks()?.state).toBe("declined");
  });

  it("does a task that ended without a report once more, and counts it failed if it again writes none", async () => {
    const tries: boolean[] = [];
    const second = setup(async (_task, _hooks, _signal, again) => {
      tries.push(again);
      return again ? "Informe al segundo intento" : "";
    });
    await second.tools.run("Dependencias");
    expect(tries).toEqual([false, true]);
    expect(second.tasks()?.list[0]).toMatchObject({ state: "done", report: "Informe al segundo intento" });

    let calls = 0;
    const empty = setup(async () => {
      calls++;
      return "  ";
    });
    await empty.tools.run("Vacía");
    expect(calls).toBe(2);
    expect(empty.tasks()?.list[0].state).toBe("failed");
  });
});
