// Turns the reviewer's answer into what GitHub accepts: summary.md, a comment in the discussion,
// and review.json, a review with comments on lines. The API refuses the whole review if one line
// is outside the diff, so such findings stay in the summary only. The summary has every finding in full:
// the agent of claude.yml cannot read comments on lines.
// Usage: node format-review.mjs <dir with result.json and files.json>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
const { HEAD_SHA, RUN_URL, RUN_NUMBER, MAX_RUNS } = process.env
const read = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))

const review = read('result.json').structured_output
const changed = new Map(
  read('files.json')
    .flat()
    .map((f) => [f.filename, newLines(f.patch ?? '')]),
)

// Line numbers of the new version that the patch shows: added and context lines.
function newLines(patch) {
  const lines = new Set()
  let next = 0
  for (const row of patch.split('\n')) {
    const hunk = row.match(/^@@ -\S+ \+(\d+)/)
    if (hunk) next = Number(hunk[1])
    else if (row.startsWith('+') || row.startsWith(' ')) lines.add(next++)
  }
  return lines
}

const onLine = (f) => changed.get(f.path)?.has(f.line) ?? false
const place = (f) => (f.path ? ` \`${f.path}${f.line ? `:${f.line}` : ''}\`` : '')
const status = { met: '✅', not_met: '❌', not_verified: '❔' }
const list = (scenarios) =>
  scenarios.map((s) => `- ${status[s.status]} ${s.name}: ${s.evidence}`).join('\n')
const met = review.scenarios.filter((s) => s.status === 'met')

const summary = [
  '### Авторевью',
  review.summary,
  `**Спецификация:** ${review.spec}`,
  list(review.scenarios.filter((s) => s.status !== 'met')),
  met.length &&
    `<details><summary>Выполнено: ${met.length}</summary>\n\n${list(met)}\n\n</details>`,
  `**Замечания: ${review.findings.length || 'нет'}**`,
  review.findings.map((f) => `- **${f.severity}**${place(f)}: ${f.text}`).join('\n'),
  `Проверенный SHA: \`${HEAD_SHA}\`. Запуск ${RUN_NUMBER} из ${MAX_RUNS}, [логи](${RUN_URL}). Решение о мерже принимает человек.`,
]
writeFileSync(join(dir, 'summary.md'), summary.filter(Boolean).join('\n\n') + '\n')

const comments = review.findings
  .filter(onLine)
  .map((f) => ({ path: f.path, line: f.line, side: 'RIGHT', body: `**${f.severity}**: ${f.text}` }))
writeFileSync(
  join(dir, 'review.json'),
  JSON.stringify({ commit_id: HEAD_SHA, event: 'COMMENT', comments }),
)
