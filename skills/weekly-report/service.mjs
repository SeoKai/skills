#!/usr/bin/env node
// Read and save your own cells in a connected weekly-report service.
//
//   node service.mjs get  --week YYYY-MM-DD
//   node service.mjs save --week YYYY-MM-DD --kind RESULT|PLAN --version N --file PATH
//
// --week is the Monday of the week the cell belongs to. The service address and your personal token
// come from ~/.config/weekly-report/service (lines `url=...` and `token=...`); neither is ever printed.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const CONFIG = path.join(os.homedir(), ".config", "weekly-report", "service")

function fail(message, code = 2) {
  console.error(message)
  process.exit(code)
}

const [command, ...rest] = process.argv.slice(2)
const options = {}
for (let i = 0; i < rest.length; i += 2) options[rest[i].replace(/^--/, "")] = rest[i + 1]

let config
try {
  config = Object.fromEntries(
    fs
      .readFileSync(CONFIG, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()]),
  )
} catch {
  fail(`not connected: ${CONFIG} does not exist`)
}
if (!config.url || !config.token) fail(`${CONFIG} needs url= and token= lines`)
const base = new URL(config.url)
const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
if (base.protocol !== "https:" && !local) fail("the service url must be https")

async function call(method, url, body) {
  let response
  try {
    response = await fetch(url, {
      method,
      redirect: "error",
      headers: { Authorization: `Bearer ${config.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch (error) {
    fail(`cannot reach the service (${error.cause?.code ?? error.message})`, 1)
  }
  const text = await response.text()
  if (response.status === 401) fail("the token is invalid or expired — issue a new one in the service", 1)
  if (response.status === 409) fail("CONFLICT: the cell changed since it was read — run get again", 3)
  if (!response.ok) fail(`request failed (${response.status}): ${text.slice(0, 300)}`, 1)
  console.log(JSON.stringify(JSON.parse(text), null, 2))
}

const endpoint = new URL("/api/weekly-reports/mine", base)
if (!/^\d{4}-\d{2}-\d{2}$/.test(options.week ?? "")) fail("need --week YYYY-MM-DD (a Monday)")

if (command === "get") {
  endpoint.searchParams.set("week", options.week)
  await call("GET", endpoint)
} else if (command === "save") {
  const version = Number(options.version)
  if (!["RESULT", "PLAN"].includes(options.kind) || !Number.isInteger(version) || !options.file) {
    fail("save needs --kind RESULT|PLAN, --version N and --file PATH")
  }
  const content = fs.readFileSync(options.file, "utf8").replace(/\r\n/g, "\n").trim()
  await call("PUT", endpoint, { kind: options.kind, weekStart: options.week, content, version })
} else {
  fail("commands: get, save")
}
