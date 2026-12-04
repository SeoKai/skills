#!/usr/bin/env node
// Connect this computer to a weekly-report service by approving in the browser — no token to copy.
//
//   node connect.mjs --url https://service.example.com    start: opens the approval page and waits
//   node connect.mjs --resume                              keep waiting for a request already started
//
// The service shows a confirmation code; the user checks it matches the one printed here and approves.
// The token then goes straight into ~/.config/weekly-report/service and is never printed.
// In an agent shell it waits up to ~100 seconds per run so the shell doesn't time out (exit 4 = still waiting,
// run --resume); in a terminal it waits until approved or the request expires.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const DIR = path.join(os.homedir(), ".config", "weekly-report")
const CONFIG = path.join(DIR, "service")
const PENDING = path.join(DIR, "connect-pending.json")
const WAIT_MS = process.stdout.isTTY ? Infinity : 100_000

function fail(message, code = 1) {
  console.error(message)
  process.exit(code)
}

const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : (args[index + 1] ?? "")
}

function serviceBase(url) {
  let base
  try {
    base = new URL(url)
  } catch {
    fail("need --url https://<service address>", 2)
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
  if (base.protocol !== "https:" && !local) fail("the service url must be https", 2)
  return base.origin
}

async function post(url, body) {
  let response
  try {
    response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  } catch (error) {
    fail(`cannot reach the service (${error.cause?.code ?? error.message})`)
  }
  const text = await response.text()
  if (!response.ok) fail(`request failed (${response.status}): ${text.slice(0, 300)}`)
  return JSON.parse(text)
}

function openBrowser(url) {
  const [command, commandArgs] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : [process.platform === "darwin" ? "open" : "xdg-open", [url]]
  try {
    spawn(command, commandArgs, { stdio: "ignore", detached: true }).on("error", () => {}).unref()
  } catch {
    // the link is printed anyway
  }
}

let pending
if (args.includes("--resume")) {
  try {
    pending = JSON.parse(fs.readFileSync(PENDING, "utf8"))
  } catch {
    fail("no connection in progress — start again with --url", 2)
  }
} else {
  const base = serviceBase(option("url"))
  const started = await post(`${base}/api/tool-connect`, { device: os.hostname().slice(0, 100) })
  pending = {
    base,
    deviceCode: started.deviceCode,
    userCode: started.userCode,
    interval: started.interval,
    expiresAt: Date.now() + started.expiresIn * 1000,
  }
  fs.mkdirSync(DIR, { recursive: true })
  fs.writeFileSync(PENDING, JSON.stringify(pending), { mode: 0o600 })
  const link = `${base}/connect?code=${pending.userCode}`
  openBrowser(link)
  console.log(`Confirmation code: ${pending.userCode}`)
  console.log(`Approve in the browser (opened automatically): ${link}`)
}
if (process.stdout.isTTY) console.log("Waiting for approval…")

const deadline = Math.min(pending.expiresAt, Date.now() + WAIT_MS)
while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, pending.interval * 1000))
  const result = await post(`${pending.base}/api/tool-connect/poll`, { deviceCode: pending.deviceCode })
  if (result.status === "PENDING") continue
  fs.rmSync(PENDING, { force: true })
  if (result.status === "APPROVED") {
    fs.writeFileSync(CONFIG, [`url=${pending.base}`, `token=${result.token}`, ""].join("\n"), { mode: 0o600 })
    fs.chmodSync(CONFIG, 0o600)
    console.log("CONNECTED — the weekly-report service is ready")
    process.exit(0)
  }
  fail(result.status === "DENIED" ? "DENIED in the browser — start again if that was a mistake" : "EXPIRED — start again with --url")
}
if (Date.now() >= pending.expiresAt) {
  fs.rmSync(PENDING, { force: true })
  fail("EXPIRED — start again with --url")
}
console.log(`WAITING — not approved yet (code ${pending.userCode}). Run: node connect.mjs --resume`)
process.exit(4)
