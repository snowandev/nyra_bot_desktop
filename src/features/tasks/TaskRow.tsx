import { Check, ChevronRight, CircleSlash, Clock, LoaderCircle, Square, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReplyTask } from "@/shared/types";
import { formatDuration } from "@/shared/lib/format";
import { Markdown } from "@/features/markdown/Markdown";
import { CommandGroup } from "@/features/terminal/CommandGroup";
import { stopTask, useCanStopTask } from "./taskControl";
import { useTaskStatus } from "./useTaskStatus";

type Props = {
  task: ReplyTask;
};

const ICONS = {
  waiting: Clock,
  retrying: Clock,
  working: LoaderCircle,
  done: Check,
  failed: TriangleAlert,
  stopped: CircleSlash,
} as const;

const isActive = (task: ReplyTask) => task.state === "waiting" || task.state === "retrying" || task.state === "working";

// One task: what it does and how it goes; open, its commands and its report. One with a command waiting for the user
// opens by itself, so the reminder above the composer can bring it into view.
export function TaskRow({ task }: Props) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const canStop = useCanStopTask(task.id) && isActive(task);
  const status = useTaskStatus(task);
  const needsYou = !!task.commands?.some((run) => run.state === "pending" || run.state === "asking");
  const open = isOpen || needsYou;
  const hasDetail = !!task.report || !!task.commands?.length || !!task.error;
  const Icon = ICONS[task.state];

  return (
    <li className={`task-row ${task.state}`}>
      <div className="task-row-line">
        <button
          type="button"
          className="task-row-head"
          aria-expanded={hasDetail ? open : undefined}
          disabled={!hasDetail}
          onClick={() => setIsOpen((value) => !value)}
        >
          <span className="task-row-icon" aria-hidden="true">
            <Icon size={14} strokeWidth={2.2} className={task.state === "working" ? "spin" : undefined} />
          </span>
          <span className="task-row-text">
            <span className="task-row-instruction">{task.instruction}</span>
            <small>
              {task.skill && <span className="task-row-skill">{task.skill}</span>}
              <span className="task-row-status">{status}</span>
              {task.durationMs !== undefined && !isActive(task) && (
                <span className="task-row-time">{formatDuration(task.durationMs)}</span>
              )}
            </small>
          </span>
          {hasDetail && (
            <ChevronRight size={15} strokeWidth={2} aria-hidden="true" className={`task-row-chevron ${open ? "open" : ""}`} />
          )}
        </button>
        {canStop && (
          <button
            type="button"
            className="icon-button small"
            aria-label={t("tasks.stopOne", { n: task.n })}
            title={t("tasks.stop")}
            onClick={() => stopTask(task.id)}
          >
            <Square size={13} strokeWidth={2.2} />
          </button>
        )}
      </div>
      {open && hasDetail && (
        <div className="task-row-detail">
          {!!task.commands?.length && <CommandGroup runs={task.commands} />}
          {task.error && <p className="task-row-error">{task.error}</p>}
          {task.report && (
            <div className="task-row-report">
              <Markdown>{task.report}</Markdown>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
