#!/usr/bin/env node
// Collect what you asked coding agents (Claude Code, Codex) to do, and how each task ended,
// from the session records on this PC. Tool calls, command output and file contents are never printed.
//
//   node sessions.mjs --since YYYY-MM-DD --until YYYY-MM-DD --root DIR [--root DIR ...]
//
// Only sessions opened inside one of the roots are read.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"

const REQUEST_MAX = 160
const OUTCOME_MAX = 200
// how a session ended says the most (what is done, what is left), so it is kept longer — from its end
const LAST_OUTCOME_MAX = 900
// shorter requests ("1", "ok, do it") say nothing alone: their outcome belongs to the task before
const MIN_REQUEST = 12

const args = process.argv.slice(2)
const roots = []
let since = ""
let until = ""
for (let i = 0; i < args.length; i += 2) {
  const [key, value] = [args[i], args[i + 1]]
  if (key === "--since") since = value
  else if (key === "--until") until = value
  else if (key === "--root") roots.push(path.resolve(value.replace(/^~/, os.homedir())))
  else fail(`unknown argument: ${key}`)
}
if (!since || !until || roots.length === 0) fail("need --since, --until and at least one --root")
const from = new Date(`${since}T00:00:00`)
const to = new Date(`${until}T23:59:59.999`)
if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) fail("dates must be YYYY-MM-DD")

function fail(message) {
  console.error(message)
  process.exit(2)
}

// The project of a session is the first folder under the root (same rule as collect.mjs)
function projectOf(cwd) {
  if (!cwd) return null
  for (const root of roots) {
    const rel = path.relative(root, cwd)
    if (rel === "") return path.basename(root)
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep)[0]
  }
  return null
}

function filesUnder(dir, depth) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return depth > 0 ? filesUnder(full, depth - 1) : []
    // files last written before the period cannot contain anything from it
    return /\.jsonl(\.zst)?$/.test(entry.name) && fs.statSync(full).mtime >= from ? [full] : []
  })
}

let unreadableZst = 0
function linesOf(file) {
  let text
  if (file.endsWith(".zst")) {
    if (!zlib.zstdDecompressSync) {
      unreadableZst += 1
      return []
    }
    text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString("utf8")
  } else {
    text = fs.readFileSync(file, "utf8")
  }
  return text.split("\n").flatMap((line) => {
    try {
      return line ? [JSON.parse(line)] : []
    } catch {
      return []
    }
  })
}

const inPeriod = (timestamp) => {
  const at = new Date(timestamp)
  return at >= from && at <= to
}

const textOf = (content) => {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .filter((part) => part && ["text", "input_text", "output_text"].includes(part.type))
    .map((part) => part.text)
    .join("\n")
}

// What the person typed: drop injected blocks and mask things that must never reach a report
function clean(text, max) {
  const cleaned = text
    .replace(/<(system-reminder|pasted_content|environment_context|user_instructions)[\s\S]*?<\/\1[^>]*>/g, " ")
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "[address]")
    .replace(/\b(?:dwk|sk|ghp|github_pat|xox[abp])[_-][A-Za-z0-9_-]{8,}/g, "[secret]")
    .replace(/((?:password|passwd|secret|token|비밀번호|암호)\s*[:=]\s*)\S+/gi, "$1[secret]")
    .replace(/\s+/g, " ")
    .trim()
  return max && cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned
}

const isInjected = (text) => /^\s*(<|# AGENTS\.md|Caveat:|\[Request interrupted)/.test(text)

// A task = one request and the last thing the agent said before the next request
function taskList() {
  const tasks = []
  return {
    tasks,
    request(at, text) {
      const request = clean(text, REQUEST_MAX)
      if (request && (request.length >= MIN_REQUEST || tasks.length === 0)) tasks.push({ at, request, outcome: "" })
    },
    outcome(at, text) {
      const outcome = clean(text)
      if (!outcome) return
      if (tasks.length === 0) tasks.push({ at, request: "", outcome: "" })
      tasks[tasks.length - 1].outcome = outcome
    },
  }
}

function readClaude(file) {
  let cwd = ""
  const list = taskList()
  for (const line of linesOf(file)) {
    cwd ||= line.cwd ?? ""
    if (line.isSidechain || line.isMeta || line.isCompactSummary || !inPeriod(line.timestamp)) continue
    if (line.type === "user") {
      if (line.origin && line.origin.kind !== "human") continue
      const text = textOf(line.message?.content)
      if (text && !isInjected(text)) list.request(line.timestamp, text)
    } else if (line.type === "assistant" && line.message?.stop_reason === "end_turn") {
      list.outcome(line.timestamp, textOf(line.message.content))
    }
  }
  return { cwd, tasks: list.tasks }
}

function readCodex(file) {
  const lines = linesOf(file)
  const meta = lines.find((line) => line.type === "session_meta")?.payload
  const cwd = meta?.cwd ?? meta?.meta?.cwd ?? ""
  // newer history modes do not store user_message events, only the raw messages
  const hasUserEvents = lines.some((line) => line.type === "event_msg" && line.payload?.type === "user_message")
  const list = taskList()
  if (typeof meta?.source === "object" && meta.source?.subagent) return { cwd, tasks: [] }
  for (const { type, payload, timestamp } of lines) {
    if (!payload || !inPeriod(timestamp)) continue
    if (type === "event_msg" && payload.type === "user_message") {
      if (!isInjected(payload.message ?? "")) list.request(timestamp, payload.message ?? "")
    } else if (type === "event_msg" && (payload.type === "task_complete" || payload.type === "turn_complete")) {
      list.outcome(timestamp, payload.last_agent_message ?? "")
    } else if (!hasUserEvents && type === "response_item" && payload.type === "message" && payload.role === "user") {
      const text = textOf(payload.content)
      if (text && !isInjected(text)) list.request(timestamp, text)
    }
  }
  return { cwd, tasks: list.tasks }
}

const claudeHome = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")
const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex")

const codexFiles = [
  ...filesUnder(path.join(codexHome, "sessions"), 3),
  ...filesUnder(path.join(codexHome, "archived_sessions"), 0),
]
const sources = [
  // projects/<folder>/<session>.jsonl — deeper files belong to subagents
  ...filesUnder(path.join(claudeHome, "projects"), 1).map((file) => ["Claude Code", file, readClaude]),
  ...codexFiles
    .filter((file) => !(file.endsWith(".zst") && codexFiles.includes(file.slice(0, -4))))
    .map((file) => ["Codex", file, readCodex]),
]

const projects = new Map()
for (const [agent, file, read] of sources) {
  const { cwd, tasks } = read(file)
  const project = projectOf(cwd)
  if (!project || tasks.length === 0) continue
  if (!projects.has(project)) projects.set(project, [])
  projects.get(project).push({ agent, tasks })
}

console.log(`# sessions: ${since} ~ ${until}`)
const day = (timestamp) => {
  const at = new Date(timestamp)
  return `${at.getMonth() + 1}/${at.getDate()}`
}
for (const [project, sessions] of [...projects].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`\n=== ${project}`)
  sessions.sort((a, b) => a.tasks[0].at.localeCompare(b.tasks[0].at))
  for (const { agent, tasks } of sessions) {
    console.log(`--- ${agent} session`)
    for (const task of tasks) {
      console.log(`  [${day(task.at)}] asked: ${task.request || "(started before the period)"}`)
      const { outcome } = task
      if (!outcome) continue
      const last = task === tasks[tasks.length - 1]
      const max = last ? LAST_OUTCOME_MAX : OUTCOME_MAX
      const shown = outcome.length <= max ? outcome : last ? `…${outcome.slice(-max)}` : `${outcome.slice(0, max)}…`
      console.log(`      ended: ${shown}`)
    }
  }
}
if (projects.size === 0) console.log("(no sessions inside the roots in this period)")
if (unreadableZst) console.log(`\n!! ${unreadableZst} compressed Codex sessions skipped — Node 22.15+ can read them`)
