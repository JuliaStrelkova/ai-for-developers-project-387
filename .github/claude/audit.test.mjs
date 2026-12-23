// Runs the steps of .github/workflows/audit.yml as they are written there, with stand-ins for gh and claude.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { parse } from 'yaml'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const workflow = parse(read('../workflows/audit.yml'))
const job = workflow.jobs.audit
const step = (name) => job.steps.find((s) => s.name === name)

const RUN_URL = 'https://example.com/run'
const success = { subtype: 'success', is_error: false, result: 'Находок нет, "всё" хорошо' }

function setup(answer = success) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'))
  mkdirSync(join(dir, 'audit'))
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer))
  writeFileSync(join(dir, 'claude'), '#!/bin/bash\ncat "$DIR/answer.json"\n', { mode: 0o755 })
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/bash
echo "\${@:1:3}" > "$DIR/target"
if [ "$4" = --body-file ]; then cp "$5" "$DIR/posted.md"; else echo "$5" > "$DIR/posted.md"; fi
`,
    { mode: 0o755 },
  )
  const run = (name) =>
    spawnSync('bash', ['-e', '-c', step(name).run], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        DIR: dir,
        RUNNER_TEMP: dir,
        GITHUB_STEP_SUMMARY: join(dir, 'step-summary'),
        GITHUB_SHA: 'd344d79',
        GH_REPO: 'owner/repo',
        JOURNAL: '7',
        RUN_URL,
      },
    })
  return { dir, run, file: (name) => readFileSync(join(dir, name), 'utf8') }
}

test('the audit runs at most once a day, by hand too, and never two at once', () => {
  assert.ok('workflow_dispatch' in workflow.on)
  for (const { cron } of workflow.on.schedule) assert.match(cron, /^\d+ \d+ /)
  assert.deepEqual(workflow.concurrency, { group: 'audit', 'cancel-in-progress': false })
  assert.ok(step('Analyse the reports')['timeout-minutes'] < job['timeout-minutes'])
})

test('the token can write issues only, and the application does not get it', () => {
  assert.deepEqual(job.permissions, { contents: 'read', issues: 'write' })
  for (const name of ['Start the application', 'Collect the Lighthouse reports'])
    assert.equal(step(name).env, undefined, name)
})

test('the agent gets the failed audits of each page', () => {
  const { dir, run, file } = setup()
  const report = (page, score) => ({
    finalDisplayedUrl: page,
    categories: { seo: { score } },
    audits: {
      good: { id: 'good', score: 1 },
      manual: { id: 'manual', score: null },
      bad: { id: 'bad', score, details: { items: [1, 2, 3, 4, 5, 6] } },
    },
  })
  writeFileSync(join(dir, 'audit/admin.report.json'), JSON.stringify(report('/admin', 0)))
  writeFileSync(join(dir, 'audit/home.report.json'), JSON.stringify(report('/', 1)))
  const { status, stderr } = run('Extract the failed audits')
  assert.equal(status, 0, stderr)
  const [admin, home] = JSON.parse(file('audit/failed.json'))
  assert.deepEqual([admin.page, admin.scores], ['/admin', { seo: 0 }])
  assert.deepEqual(
    admin.failed.map(({ id, items }) => [id, items]),
    [['bad', [1, 2, 3, 4, 5]]],
  )
  assert.deepEqual(home.failed, [])
})

test('the answer of the agent gets to the journal with the commit and the run', () => {
  const { run, file } = setup()
  for (const name of ['Analyse the reports', 'Publish the result']) {
    const { status, stderr } = run(name)
    assert.equal(status, 0, `${name}: ${stderr}`)
  }
  assert.equal(file('target'), 'issue comment 7\n')
  for (const text of [success.result, 'd344d79', RUN_URL])
    assert.ok(file('posted.md').includes(text), text)
})

test('an answer that is not an analysis fails the step, the journal learns about it', () => {
  for (const change of [{ is_error: true }, { subtype: 'error_max_turns' }, { result: '' }])
    assert.notEqual(setup({ ...success, ...change }).run('Analyse the reports').status, 0)
  assert.equal(step('Report a failure').if, 'failure()')
  const { run, file } = setup()
  assert.equal(run('Report a failure').status, 0)
  assert.equal(file('target'), 'issue comment 7\n')
  assert.ok(file('posted.md').includes(RUN_URL))
})
