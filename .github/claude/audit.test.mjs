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
const issue = { title: 'Нет "значка" $(id)', body: '### Проблема\n`404` \\ "x"' }
const success = {
  subtype: 'success',
  is_error: false,
  structured_output: { summary: 'Итог, "всё" хорошо', new_issues: [], comments: [] },
}
const answer = (change) => ({
  ...success,
  structured_output: { ...success.structured_output, ...change },
})

function setup(answer = success) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'))
  mkdirSync(join(dir, 'audit'))
  // Comments go to open issues only: 5 is closed, 99 does not exist.
  writeFileSync(
    join(dir, 'audit/issues.json'),
    '[{"number": 4, "state": "OPEN"}, {"number": 5, "state": "CLOSED"}]',
  )
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer))
  writeFileSync(join(dir, 'claude'), '#!/bin/bash\ncat "$DIR/answer.json"\n', { mode: 0o755 })
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/bash
printf '%s|' "$@" >> "$DIR/calls"; echo >> "$DIR/calls"
if [ "\${@: -2:1}" = --body-file ]; then cp "\${@: -1}" "$DIR/$2-$3.md"; else echo "\${@: -1}" > "$DIR/$2-$3.md"; fi
if [ "$2" = create ]; then echo https://example.com/issues/8; fi
`,
    { mode: 0o755 },
  )
  const run = (name) =>
    spawnSync('bash', ['-eo', 'pipefail', '-c', step(name).run], {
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

test('the audit is about main', () => {
  assert.equal(job.if, "github.ref == 'refs/heads/main'")
})

test('the agent has neither a shell nor the GitHub token', () => {
  const { env, run } = step('Analyse the reports')
  assert.equal(env.GH_TOKEN, undefined)
  assert.equal(workflow.env.GH_TOKEN, undefined)
  assert.match(run, /--tools Read,Grep,Glob /)
  assert.deepEqual(JSON.parse(read('audit-settings.json')).permissions.allow, [
    'Read',
    'Grep',
    'Glob',
  ])
})

test('without the list of issues the audit stops', () => {
  assert.equal(job.defaults.run.shell, 'bash')
  const { dir, run } = setup()
  writeFileSync(join(dir, 'gh'), '#!/bin/bash\nexit 1\n')
  assert.notEqual(run('Collect the issues').status, 0)
})

test('the agent gets all issues but the journal, closed ones and comments too', () => {
  const { dir, run, file } = setup()
  const listed = (number) => ({
    number,
    state: 'CLOSED',
    stateReason: 'NOT_PLANNED',
    labels: [{ name: 'audit', color: 'FBCA04' }],
    comments: [{ id: 'x', author: { login: 'guest' }, body: 'Не нужно' }],
  })
  writeFileSync(join(dir, 'list.json'), JSON.stringify([listed(7), listed(4)]))
  writeFileSync(join(dir, 'gh'), '#!/bin/bash\necho "$*" > "$DIR/calls"\ncat "$DIR/list.json"\n')
  const { status, stderr } = run('Collect the issues')
  assert.equal(status, 0, stderr)
  assert.match(file('calls'), /^issue list --state all --limit 500 --json /)
  const fields = file('calls').trim().split(' ').at(-1).split(',')
  for (const field of ['number', 'title', 'state', 'stateReason', 'body', 'comments'])
    assert.ok(fields.includes(field), field)
  assert.deepEqual(JSON.parse(file('audit/issues.json')), [
    { ...listed(4), labels: ['audit'], comments: [{ author: 'guest', body: 'Не нужно' }] },
  ])
})

test('new issues, comments and the summary are published', () => {
  const { run, file } = setup(
    answer({
      new_issues: [issue, issue],
      comments: [4, 5, 99].map((number) => ({ number, body: 'Факт' })),
    }),
  )
  for (const name of ['Analyse the reports', 'Publish the result']) {
    const { status, stderr } = run(name)
    assert.equal(status, 0, `${name}: ${stderr}`)
  }
  const create = `issue|create|--label|audit|--title|${issue.title}|--body-file|body.md|\n`
  assert.equal(
    file('calls'),
    `${create}${create}issue|comment|4|--body-file|body.md|\nissue|comment|7|--body-file|comment.md|\n`,
  )
  assert.equal(file('create---label.md'), `${issue.body}\n`)
  assert.equal(file('comment-4.md'), 'Факт\n')
  const link = 'https://example.com/issues/8'
  for (const text of [success.structured_output.summary, `${link} ${link}`, 'd344d79', RUN_URL])
    assert.ok(file('comment-7.md').includes(text), text)
})

test('without findings only the journal gets a comment', () => {
  const { run, file } = setup()
  run('Analyse the reports')
  const { status, stderr } = run('Publish the result')
  assert.equal(status, 0, stderr)
  assert.equal(file('calls'), 'issue|comment|7|--body-file|comment.md|\n')
  assert.match(file('comment-7.md'), /Новые issue:\*\* нет/)
})

test('an answer that is not an analysis fails the step, the journal learns about it', () => {
  for (const change of [
    { is_error: true },
    { subtype: 'error_max_turns' },
    { structured_output: null },
  ])
    assert.notEqual(setup({ ...success, ...change }).run('Analyse the reports').status, 0)
  // A job that runs out of time is cancelled, not failed.
  assert.equal(step('Report a failure').if, 'failure() || cancelled()')
  const { run, file } = setup()
  assert.equal(run('Report a failure').status, 0)
  assert.ok(file('comment-7.md').includes(RUN_URL))
})
