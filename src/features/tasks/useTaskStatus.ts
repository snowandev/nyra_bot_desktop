import { useTranslation } from "react-i18next";
import type { ReplyTask, TaskActivity } from "@/shared/types";
import { fileName } from "@/shared/lib/paths";

// What a task is doing, as its row says it
export function useTaskStatus(task: ReplyTask) {
  const { t } = useTranslation();
  const activityText = (activity: TaskActivity) => {
    switch (activity.kind) {
      case "read":
        return t("tasks.activity.read", { name: fileName(activity.path) });
      case "list":
      case "outline":
        return t("tasks.activity.folder", { name: activity.path || "/" });
      case "grep":
      case "find":
        return t("tasks.activity.folderSearch", { query: activity.query });
      case "search":
        return t("tasks.activity.webSearch", { query: activity.query });
      case "command":
        return t("tasks.activity.command", { command: activity.command });
    }
  };
  switch (task.state) {
    case "waiting":
      return t("tasks.state.waiting");
    case "retrying":
      return t("tasks.state.retrying");
    case "working":
      return task.activity ? activityText(task.activity) : t("tasks.state.working");
    case "done":
      return t("tasks.state.done");
    case "failed":
      return t("tasks.state.failed");
    case "stopped":
      return t("tasks.state.stopped");
  }
}
