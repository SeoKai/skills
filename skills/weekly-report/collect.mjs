#!/usr/bin/env node
// Collect your own commits from every git repo under the given roots.
//
//   node collect.mjs --since YYYY-MM-DD --until YYYY-MM-DD --root DIR [--root DIR ...] --author PATTERN [--author PATTERN ...]
//   node collect.mjs --list-authors --root DIR [--root DIR ...] [--days N]
//
// Repos are fetched first (read-only for working trees). Output is grouped by
// project (the first folder under a root) and repo.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

function fail(message) {
  console.error(message)
  process.exit(2)
}

const args = process.argv.slice(2)
const roots = []
const authors = []
let list = false
let since = ""
let until = ""
let days = "180"
while (args.length) {
  const key = args.shift()
  if (key === "--list-authors") list = true
  else if (key === "--since") since = args.shift()
  else if (key === "--until") until = args.shift()
  else if (key === "--root") roots.push(path.resolve(args.shift().replace(/^~/, os.homedir())))
  else if (key === "--author") authors.push(`--author=${args.shift()}`)
  else if (key === "--days") days = args.shift()
  else fail(`unknown argument: ${key}`)
}
if (roots.length === 0) fail("need at least one --root")
if (!list && (!since || !until || authors.length === 0)) fail("collect mode needs --since, --until and at least one --author")

function git(repo, ...command) {
  return execFileSync("git", ["-C", repo, ...command], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).replace(/\n+$/, "")
}

// git commands that may fail on a broken or empty repo without stopping the run
function tryGit(repo, ...command) {
  try {
    return git(repo, ...command)
  } catch (error) {
    if (error.code === "ENOENT") fail("git is not installed or not on PATH")
    return ""
  }
}

// repos up to two folders below a root
function reposUnder(dir, depth) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    if (!entry.isDirectory() || entry.name === "node_modules") return []
    if (entry.name === ".git") return [dir]
    return depth > 0 ? reposUnder(path.join(dir, entry.name), depth - 1) : []
  })
}

function listRepos() {
  return roots.flatMap((root) => {
    if (!fs.existsSync(root)) {
      console.error(`!! ROOT NOT FOUND: ${root}`)
      return []
    }
    return reposUnder(root, 2)
      .sort()
      .map((repo) => {
        const parts = path.relative(root, repo).split(path.sep).filter(Boolean)
        return { repo, project: parts[0] ?? path.basename(root), rel: parts.join("/") || "." }
      })
  })
}

if (list) {
  const config = (key) => tryGit(os.homedir(), "config", "--global", key)
  console.log(`# git config: ${config("user.name")} <${config("user.email")}>`)
  console.log(`# commit authors in the last ${days} days (count, merges excluded):`)
  const counts = new Map()
  for (const { repo } of listRepos()) {
    const out = tryGit(repo, "log", "--all", "--no-merges", `--since=${days} days ago`, "--format=%an <%ae>")
    for (const author of out.split("\n").filter(Boolean)) counts.set(author, (counts.get(author) ?? 0) + 1)
  }
  for (const [author, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(5)} ${author}`)
  process.exit(0)
}

console.log(`# period: ${since} ~ ${until}`)

for (const { repo, project, rel } of listRepos()) {
  const name = path.basename(repo)
  try {
    git(repo, "fetch", "--all", "--prune", "--quiet")
  } catch (error) {
    if (error.code === "ENOENT") fail("git is not installed or not on PATH")
    const reason = String(error.stderr ?? "").split("\n")[0]
    console.log(`!! FETCH FAILED: ${rel} — remote commits may be missing: ${reason}`)
  }

  const hashes = tryGit(
    repo,
    "log",
    "--branches",
    "--remotes",
    "--no-merges",
    ...authors,
    `--since=${since} 00:00:00`,
    `--until=${until} 23:59:59`,
    "--format=%h",
  )
    .split("\n")
    .filter(Boolean)
  if (hashes.length === 0) continue

  console.log(`\n=== ${project} / ${name} (${rel})`)
  for (const hash of hashes) {
    const mark = tryGit(repo, "branch", "-r", "--contains", hash) ? "" : " [unpushed]"
    const head = tryGit(repo, "show", "-s", "--date=format:%Y-%m-%d(%a) %H:%M", "--format=%h · %ad · %s", hash)
    console.log(`--- ${name} ${head}${mark}`)
    for (const line of tryGit(repo, "show", "-s", "--format=%b", hash).split("\n")) {
      if (line.trim() && !/^(co-authored-by|signed-off-by|claude-session):/i.test(line)) console.log(`    ${line}`)
    }
    const stat = tryGit(repo, "show", "--stat", "--format=", hash).split("\n").at(-1)
    if (stat) console.log(`    [stat]${stat}`)
  }
}
