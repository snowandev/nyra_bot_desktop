import { SquareTerminal, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CommandRun } from "@/shared/types";
import { useSkillsContext } from "@/features/skills/skillsContext";
import { approveCommand } from "./commandControl";
import { goToCommand } from "./commandVisibility";
import { runLabel } from "./programs";
import { runRisk } from "./skillScripts";

type Props = {
  // Every command of the reply waiting for permission, its own and its tasks'
  runs: CommandRun[];
};

const valueOf = (run: CommandRun) => run.code?.source ?? run.command;

// Above the composer while several commands wait at once, wherever their cards are: go to the first, or approve them
// all after seeing the list. One worth a second look (deleting, sudo, downloading and running) is never approved here.
export function PendingCommands({ runs }: Props) {
  const { t } = useTranslation();
  const { skills } = useSkillsContext();
  const [isListing, setIsListing] = useState(false);
  const risky = new Set(runs.filter((run) => runRisk(run, valueOf(run), skills)).map((run) => run.id));
  const safe = runs.filter((run) => !risky.has(run.id));

  function approveSafe() {
    for (const run of safe) approveCommand(run.id, valueOf(run), false);
    setIsListing(false);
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
        <button
          type="button"
          className="primary-button small"
          aria-expanded={isListing}
          onClick={() => setIsListing((value) => !value)}
        >
          {t("terminal.pending.approveAll")}
        </button>
      </div>
      {isListing && (
        <div className="pending-commands-list">
          <ul>
            {runs.map((run) => (
              <li key={run.id} className={risky.has(run.id) ? "risky" : undefined}>
                {risky.has(run.id) && <TriangleAlert size={13} strokeWidth={2.2} aria-hidden="true" />}
                <code>{runLabel(run)}</code>
                {risky.has(run.id) && <small>{t("terminal.pending.reviewByHand")}</small>}
              </li>
            ))}
          </ul>
          <span className="pending-commands-actions">
            <button type="button" className="primary-button small" disabled={safe.length === 0} onClick={approveSafe}>
              {t("terminal.pending.approve", { count: safe.length })}
            </button>
            <button type="button" className="ghost-button small" onClick={() => setIsListing(false)}>
              {t("terminal.pending.cancel")}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
