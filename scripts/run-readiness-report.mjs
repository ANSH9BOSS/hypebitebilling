import { execSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const outDir = path.resolve("reports")
fs.mkdirSync(outDir, { recursive: true })
const jsonPath = path.join(outDir, "vitest-results.json")
const htmlPath = path.join(outDir, "readiness-report.html")

let exitCode = 0
try {
  execSync(`npx vitest run --reporter=json --outputFile="reports/vitest-results.json"`, { stdio: "inherit" })
} catch {
  exitCode = 1
}

const raw = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, "utf8")) : { testResults: [], numPassedTests: 0, numFailedTests: 0, numTotalTests: 0 }
const rows = (raw.testResults || [])
  .map((f) => {
    const name = path.relative(process.cwd(), f.name || "").replace(/\\/g, "/")
    const passed = (f.assertionResults || []).filter((a) => a.status === "passed").length
    const failed = (f.assertionResults || []).filter((a) => a.status === "failed").length
    const status = failed > 0 ? "FAIL" : "PASS"
    return `<tr><td>${name}</td><td class="${status.toLowerCase()}">${status}</td><td>${passed}</td><td>${failed}</td></tr>`
  })
  .join("\n")

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>HypeBite Hosting — Automated Readiness Report</title>
<style>
  body { font-family: system-ui, sans-serif; background: #0a0a0c; color: #f2f2f5; max-width: 960px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.5rem; margin-bottom: .25rem; }
  .meta { color: #9a9aa6; font-size: .875rem; margin-bottom: 1.5rem; }
  .cards { display: flex; gap: 1rem; margin-bottom: 1.5rem; }
  .card { flex: 1; background: #141418; border: 1px solid #26262e; border-radius: 12px; padding: 1rem; }
  .card strong { display: block; font-size: 1.5rem; }
  table { width: 100%; border-collapse: collapse; background: #141418; border: 1px solid #26262e; border-radius: 12px; overflow: hidden; font-size: .875rem; }
  th, td { padding: .65rem .85rem; border-bottom: 1px solid #22222a; text-align: left; }
  th { background: #1b1b22; color: #b5b5c0; font-size: .75rem; text-transform: uppercase; letter-spacing: .06em; }
  .pass { color: #4ade80; font-weight: 600; }
  .fail { color: #f87171; font-weight: 600; }
</style>
</head>
<body>
  <h1>HypeBite Hosting — Automated Readiness Report</h1>
  <div class="meta">Generated: ${new Date().toISOString()} · Secrets redacted</div>
  <div class="cards">
    <div class="card"><span>Total Tests</span><strong>${raw.numTotalTests ?? 0}</strong></div>
    <div class="card"><span>Passed</span><strong class="pass">${raw.numPassedTests ?? 0}</strong></div>
    <div class="card"><span>Failed</span><strong class="fail">${raw.numFailedTests ?? 0}</strong></div>
  </div>
  <table>
    <thead><tr><th>Suite</th><th>Status</th><th>Passed</th><th>Failed</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`

fs.writeFileSync(htmlPath, html)
console.log(`Readiness HTML report written to ${htmlPath}`)
process.exit(exitCode)
