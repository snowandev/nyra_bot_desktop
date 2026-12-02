import { ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ReplyTasks } from "@/shared/types";
import { decideTasks, useAwaitingConsent } from "./taskControl";
import { TaskRow } from "./TaskRow";

type Props = {
  tasks: ReplyTasks;
};

// The tasks a reply split its work into, each on its row; with a paid API, first the question to let them run
export function TasksCard({ tasks }: Props) {
  const { t } = useTranslation();
  const isAsking = useAwaitingConsent(tasks.id);
  const total = tasks.list.length;
  const finished = tasks.list.filter((task) => ["done", "failed", "stopped"].includes(task.state)).length;
  const summary =
    tasks.state === "proposed"
      ? t("tasks.proposed", { count: total })
      : tasks.state === "declined"
        ? t("tasks.declined")
        : finished === total
          ? t("tasks.allEnded", { count: total })
          : t("tasks.progress", { done: finished, count: total });

  return (
    <section className={`tasks-card ${tasks.state}`} aria-label={t("tasks.label")}>
      <div className="tasks-card-head">
        <span className="tasks-card-icon" aria-hidden="true">
          <ListChecks size={16} strokeWidth={2} />
        </span>
        <span className="tasks-card-title">
          <b>{t("tasks.title")}</b>
          <small role="status">{summary}</small>
        </span>
      </div>
      {isAsking && (
        <div className="tasks-card-consent">
          <p>{t("tasks.consent", { count: total })}</p>
          <span className="tasks-card-actions">
            <button type="button" className="primary-button small" onClick={() => decideTasks(tasks.id, true)}>
              {t("tasks.run", { count: total })}
            </button>
            <button type="button" className="outline-button small" onClick={() => decideTasks(tasks.id, false)}>
              {t("tasks.answerWithout")}
            </button>
          </span>
        </div>
      )}
      <ol className="tasks-card-list">
        {tasks.list.map((task) => (
          <TaskRow key={task.id} task={task} />
        ))}
      </ol>
    </section>
  );
}
