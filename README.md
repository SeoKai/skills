**English** | [한국어](README.ko.md)

# skills

Agent skills by [SeoKai](https://github.com/SeoKai). They follow the open Agent Skills format (`SKILL.md`), so they work with Claude Code, Codex, Cursor and other agents that support skills.

| Skill | What it does |
|---|---|
| [`weekly-report`](skills/weekly-report/SKILL.md) | Builds your weekly work report from your own git commits |

## Install

```bash
npx skills add SeoKai/skills
```

The installer lets you pick skills and links them into every agent it finds on your machine. To install by hand, copy `skills/weekly-report/` into your agent's skills folder (for Claude Code: `~/.claude/skills/`).

## weekly-report

Every Friday, "what did I do this week?" takes a while to piece together from memory. This skill reads **your own commits** across all your local repos and writes the report for you.

- **Copy-ready summary**: one line per change, ready to paste into a spreadsheet or message
- **Details per change**: problem, change, related fixes and background, taken from commit messages. Reasons that can't be found are marked *(inferred)*, never made up
- **Changes, not commits**: one feature committed across backend, web and app becomes one item. Release and build chores are left out of the summary
- **Work outside git**: asks once about field work, tests or meetings that left no commits
- **Adds up over time**: each weekly note is linked into a monthly note, and monthly notes into a yearly one

### Usage

Ask your agent for a *weekly report* (in Claude Code you can also type `/weekly-report`). You can pass a range such as "last week" or "9/7~9/11". The default is Monday of this week through today.

**First run:** the skill asks three things:
1. The folders that hold your repos
2. Your commit identities. It suggests them from `git config` and your repos' history; you just confirm
3. Where to save the notes

With the first draft it also asks whether project names or sentences should read like your usual reports (you can paste a few past lines). Your answer, and any later correction, is remembered for next week.

Settings live in `~/.config/weekly-report/config.json`, shared by every agent. See [SKILL.md](skills/weekly-report/SKILL.md#config) for the fields.

### Obsidian recommended

The notes are plain markdown and work in any folder. Inside an [Obsidian](https://obsidian.md) vault, the `[[links]]` between weekly, monthly and yearly notes become clickable, and backlinks show up automatically.

### Requirements

- `git` and `bash` (on Windows, Git Bash, which comes with Git for Windows)
- Repos with a remote are fetched (`git fetch`) before reading. Working trees are never modified

### Privacy

Everything runs locally. Your commit messages are read by the agent you use, and so are sent to that agent's model provider, the same as any other agent task.

## Feedback

Bugs, ideas and requests are welcome at **seokai0509@gmail.com**. I'll keep improving the skills based on your feedback.

## License

[MIT](LICENSE)
