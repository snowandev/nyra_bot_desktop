# Changelog

What changes in each version of Nyra Bot. The same notes in Spanish are in [CHANGELOG.es.md](CHANGELOG.es.md).

## 0.9.9 · 2026-12-15

### New
- Each folder has its own home. From there you start conversations that stay in the folder, see the ones it already has by date with their last line, search by title and open the files you attached in them.
- Pick a color for each folder, one of Nyra's six or any other with the picker. It shows in the sidebar, on its home and in its conversations.

### Improvements
- If Nyra wants to remember something after reading content from outside the conversation, like a web page or a file, it now asks you before saving it.
- When you approve several commands at once, only the ones that read without changing anything are approved, and only the ones you saw in the list. The rest are approved from their own card.
- The sensitive data notice finds more passwords and keys, including ones in comments or inside a web address.
- Nyra uses less memory after you open many conversations, and a folder's home loads faster.

### Fixes
- A presentation or spreadsheet crafted to cause trouble can no longer fill up memory when it's opened.

## 0.9.8 · 2026-12-02

### New
- Nyra can split a big request into tasks that work at the same time, each with its own context and tools, and then answer with what they found. For example, checking a project's security part by part. In the reply you see each task, what it's doing and its report, and you can stop one without stopping the rest.
- When several commands need your permission at once, a notice above the text box lets you review them or approve them all. Commands that delete files, use sudo or download and run something are reviewed one by one.

### Improvements
- Nyra works out better how much room is left in the context: it learns from each model's real token counts and, if an Ollama model isn't loaded, asks for its real size before starting.
- If there's no room left to read the folder's files, Nyra says so when it finishes and suggests how to free some up.
- With a paid API, Nyra asks before starting tasks in parallel.
- If the provider asks to wait because of too many requests, the task waits and tries again by itself.

### Fixes
- Nyra no longer runs out of room to read a folder because of an old memory limit or because it counted the folder's index twice.
- When Nyra asks to read several parts of a command's output at once, it now reads them all and finishes its reply.

## 0.9.7 · 2026-12-02

### New
- Attach PowerPoint presentations (.pptx): Nyra reads their slides and also their colors, fonts and layout.
- Ask Nyra for a presentation and it makes it in the chat, with a thumbnail of each slide, ready to save as .pptx.
- Ask for changes to an attached presentation: add, change, delete or move slides in the same style as the original. Nyra makes a new version and your file stays as it was.

### Improvements
- When you copy a reply or a document, tables, lists, headings and bold text paste as such in Word, Google Docs or email.
- The viewer of an audio that's already transcribed shows only the player.

### Fixes
- Nyra no longer tries to open with code an attached presentation it only had as text.

## 0.9.6 · 2026-11-22

### New
- Ask Nyra to transcribe an audio again, in the chat or with the button you see when you open it. Earlier transcripts stay, so you can compare them.

### Improvements
- Transcripts no longer pile up next to the audio in your message: they are in the reply and in the files panel.
- Nyra uses much less memory with long audio and keeps responding while it does heavy work.

### Fixes
- Closing Nyra no longer loses which transcript belongs to each audio.
- A private key pasted only in part is now hidden when you click "Hide before sending".
- A skill can no longer lose its main file when you add another with the same name in lowercase.
- On Windows, the warning shows again when a command uses a path outside the folder.
- If you type in Japanese, Chinese or Korean, the Enter you use to pick a word no longer sends the message.
- Fixes in dictation, web search, the file changes Nyra proposes and importing skills.

## 0.9.5 · 2026-11-20

### New
- Record your computer's audio and your microphone at the same time, to get the audio of any app.
- Choose in Settings which microphone Nyra uses.
- Listen to the audio in the chat: opening one shows a player.

### Fixes
- "Automatic" no longer turns itself off when you pick a model in another window.
- The text box no longer keeps waiting for the answer to a command that already finished.
- When Nyra clicks on your screen, it no longer mistakes it for its own window when another one is in front.

## 0.9.4 · 2026-11-17

### New
- The installers now look like Nyra, on macOS, Windows and Linux.

### Improvements
- Nyra chooses better between searching the web, its browser and your screen. If you ask it to look something up in Chrome, it opens the browser instead of searching first.

### Fixes
- Stopping a reply now also stops right away what Nyra was doing on your screen.
- When Nyra uses your keyboard, it no longer types into its own window. It asks you to click in your app first.
- Nyra no longer freezes when you change the interface language.

## 0.9.3 · 2026-11-15

### Improvements
- On macOS, Nyra now keeps its permissions for the screen, Accessibility and the microphone when it updates. It will ask for them one last time after this update.

## 0.9.2 · 2026-11-15

### New
- Click a diagram or chart in a reply to see it large. Zoom with the wheel or a pinch, drag to move around and double-click to fit it.
- Long code blocks show only their first lines until you open them, and lines too long for the chat can be wrapped.

### Improvements
- Replies read better, with clearer headings, dividers, strikethrough, task lists with boxes in your accent color and diffs that shade the added and removed lines.
- Nyra finds things more accurately on large screens like 4K ones when it uses your mouse and keyboard.
- The macOS icon is now the same size as the other apps in the Dock.

### Fixes
- Footnote numbers in replies now take you to the note and back, and there's no longer a title in another language above them. In a PDF they're numbered and placed at the end.
- The default model you pick in the welcome is used right away, also in the quick bar, without restarting Nyra.

## 0.9.1 · 2026-11-15

### Improvements
- A long model name no longer widens the message box: it ends in "…" and shows in full when you hover over it.

### Fixes
- The quick bar no longer shows a gray band underneath on Windows.

## 0.9.0 · 2026-11-15

### New
- First public version of Nyra Bot for macOS, Windows and Linux.
- Chat with local models (Ollama and LM Studio) or cloud ones (Claude, OpenAI and Gemini), and switch models in the middle of a conversation.
- Connect a folder so the model reads your files and proposes changes you review before applying.
- The Code space, with projects, pending changes and Git.
- Web search with cited sources, memories, skills and MCP connections.
- Audio transcription and dictation on your computer.
- Nyra's browser, and help on your screen with the mouse and keyboard.
- Import your Claude Code conversations, with their files.
