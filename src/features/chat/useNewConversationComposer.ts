import { useTranslation } from "react-i18next";
import { useDraft } from "@/shared/hooks/useDraft";
import type { Attachment } from "@/shared/types";
import { type ComposerCommand, initRequestOf, messageForNew } from "./reply/commands";
import type { SendOptions } from "./reply/useChat";
import { useNewConversationSkills } from "./useNewConversationSkills";

type Options = {
  draftKey: string;
  // The skills it starts with, instead of Settings' (a project's home starts with the project's)
  defaultSkills?: string[];
  onSend: (text: string, attachments: Attachment[], references: string[], options: SendOptions) => void;
  // What the new conversation gets besides its message and skills (privacy, folder, project…), with the skill
  // invoked for it
  sendOptions: (invokedSkill: string | null) => SendOptions;
  // /init needs a folder of the computer for its NYRA.md
  canWriteGuide: boolean;
  isBusy: boolean;
};

// The composer of a screen that starts a conversation (the welcome, a folder's home, a project's home): its draft, its
// skills, /init and /new, the same on every screen
export function useNewConversationComposer({ draftKey, defaultSkills, onSend, sendOptions, canWriteGuide, isBusy }: Options) {
  const { t } = useTranslation();
  const [draft, setDraft] = useDraft(draftKey);
  const { skills, skillNames, setChosenSkills, isSkillPickerOpen, setIsSkillPickerOpen, invokedSkill } =
    useNewConversationSkills(defaultSkills);

  // writesGuide: sent with /init
  function start(text: string, attachments: Attachment[], writesGuide: boolean) {
    onSend(text, attachments, [], {
      ...sendOptions(invokedSkill.skill),
      skills: skillNames,
      skill: invokedSkill.skill ?? undefined,
      // Even if a conversation is still active behind this screen, the message never goes into it
      newConversation: true,
      ...(writesGuide && { writesGuide }),
    });
    invokedSkill.clear();
    setDraft("");
  }

  function onSubmit(attachments: Attachment[]) {
    // This already is a new conversation: "/new …" sends what follows, and /new alone has nothing to do
    const forGuide = canWriteGuide ? initRequestOf(draft.trim()) : null;
    if (forGuide !== null) return start(forGuide || t("commands.init.message"), attachments, true);
    const text = messageForNew(draft.trim()) ?? draft.trim();
    if (!text && attachments.length === 0) return setDraft("");
    start(text, attachments, false);
  }

  // /init: the new conversation writes the folder's NYRA.md
  const commands: ComposerCommand[] = [
    {
      name: "init",
      run: () => start(t("commands.init.message"), [], true),
      unavailable: !canWriteGuide ? t("commands.init.noFolder") : isBusy ? t("commands.init.busy") : undefined,
    },
  ];

  const composerProps = {
    value: draft,
    onChange: setDraft,
    onSubmit,
    commands,
    skillNames,
    onChangeSkills: setChosenSkills,
    isSkillPickerOpen,
    onSkillPickerOpenChange: setIsSkillPickerOpen,
    invokedSkill,
  };

  return { skills, skillNames, invokedSkill, setDraft, composerProps };
}
