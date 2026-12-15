import { SquareTerminal, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CommandRun } from "@/shared/types";
import { useSkillsContext } from "@/features/skills/skillsContext";
import { approveCommand } from "./commandControl";
import { goToCommand } from "./commandVisibility";
import { runLabel } from "./programs";
import { isReadOnlyCommand } from "./readOnlyCommands";
import { runRisk } from "./skillScripts";

type Props = {
  // Every command of the reply waiting for permission, its own and its tasks'
  runs: CommandRun[];
};

// A command as the list showed it: what gets approved is exactly what the user saw
type Listed = { id: string; label: string; value: string; readOnly: boolean; risky: boolean };

const valueOf = (run: CommandRun) => run.code?.source ?? run.command;

// Above the composer while several commands wait at once, wherever their cards are: go to the first, or approve
// together the ones that only read. Programs and anything that may change something are approved from their card.
export function PendingCommands({ runs }: Props) {
  const { t } = useTranslation();
  const { skills } = useSkillsContext();
  // Taken when the list opens, so a command arriving just before the click is never approved unseen
  const [listed, setListed] = useState<Listed[] | null>(null);

  const listedNow = (run: CommandRun): Listed => {
    const value = valueOf(run);
    const risky = Boolean(runRisk(run, value, skills));
    return { id: run.id, label: runLabel(run), value, readOnly: !run.code && !risky && isReadOnlyCommand(value), risky };
  };
  const anyReadOnly = runs.some((run) => listedNow(run).readOnly);
  const waiting = new Set(runs.map((run) => run.id));
  const shown = listed?.filter((item) => waiting.has(item.id)) ?? [];
  const approvable = shown.filter((item) => item.readOnly);

  function approveListed() {
    for (const item of approvable) approveCommand(item.id, item.value, false);
    setListed(null);
  }

  return (
    <div className="command-reminder pending-commands" role="status">
      <div className="pending-commands-line">
        <SquareTerminal size={15} strokeWidth={2} aria-hidden="true" />
        <span className="text">
          <b>{t("terminal.pending.count", { count: runs.length })}</b>
        </span>
        <button type="button" className="outline-button small" onClick={() => goToCommand(runs[0].id)}>
          {t("terminal.pending.review")}
        </button>
        {anyReadOnly && (
          <button
            type="button"
            className="primary-button small"
            aria-expanded={listed !== null}
            onClick={() => setListed(listed ? null : runs.map(listedNow))}
          >
            {t("terminal.pending.approveAll")}
          </button>
        )}
      </div>
      {listed && (
        <div className="pending-commands-list">
          <p>{t("terminal.pending.onlyReading")}</p>
          <ul>
            {shown.map((item) => (
              <li key={item.id} className={item.readOnly ? undefined : item.risky ? "risky" : "by-hand"}>
                {item.risky && <TriangleAlert size={13} strokeWidth={2.2} aria-hidden="true" />}
                <code>{item.label}</code>
                {!item.readOnly && <small>{t("terminal.pending.fromItsCard")}</small>}
              </li>
            ))}
          </ul>
          <span className="pending-commands-actions">
            <button
              type="button"
              className="primary-button small"
              disabled={approvable.length === 0}
              onClick={approveListed}
            >
              {t("terminal.pending.approve", { count: approvable.length })}
            </button>
            <button type="button" className="ghost-button small" onClick={() => setListed(null)}>
              {t("terminal.pending.cancel")}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
