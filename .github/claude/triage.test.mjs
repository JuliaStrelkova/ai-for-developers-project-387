// Runs .github/workflows/triage.yml as it is written there: the condition of the job through arbitre,
// the steps through bash with stand-ins for gh and claude.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { parse, stringify } from 'yaml'

const workflow = parse(readFileSync(new URL('../workflows/triage.yml', import.meta.url), 'utf8'))
const job = workflow.jobs.triage
const step = (name) => job.steps.find((s) => s.name === name)

// Whether the job starts for this issue. Its steps are replaced: only the condition matters.
function starts({ association = 'OWNER', type = 'User', labels = [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  const jobs = { triage: { ...job, steps: [{ run: 'true' }] } }
  const issue = {
    number: 1,
    author_association: association,
    user: { type },
    labels: labels.map((name) => ({ name })),
  }
  writeFileSync(join(dir, 'triage.yml'), stringify({ ...workflow, jobs }))
  writeFileSync(join(dir, 'event.json'), JSON.stringify({ action: 'opened', issue }))
  const { stdout, stderr } = spawnSync(
    'arbitre',
    ['run', '-e', 'issues', '--event-file', 'event.json', 'triage.yml'],
    { cwd: dir, encoding: 'utf8' },
  )
  const output = stdout + stderr
  assert.match(output, /\[job\] triage/, output)
  // On macOS arbitre skips a Linux job too, but for another reason and after the condition.
  return !output.includes('its if condition is false')
}

test('issues of trusted authors are analysed, those of others are not', () => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR'])
    assert.equal(starts({ association }), true, association)
  for (const association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR'])
    assert.equal(starts({ association }), false, association)
  assert.equal(starts({ type: 'Bot' }), false, 'Bot')
})

test('tickets that the skills prepared are not analysed again', () => {
  assert.equal(starts({ labels: ['enhancement'] }), true)
  assert.equal(starts({ labels: ['enhancement', 'ready-for-agent'] }), false)
})

test('issues to analyse wait for each other, skipped ones do not take a place in the queue', () => {
  assert.deepEqual(workflow.concurrency, {
    group: `triage-\${{ ${job.if} && 'queue' || github.run_id }}`,
    queue: 'max',
  })
})

test('an analysis that runs out of time fails its step, so that the failure is reported', () => {
  assert.ok(step('Analyse the issue')['timeout-minutes'] < job['timeout-minutes'])
})

const RUN_URL = 'https://example.com/run'

// Runs a step in dir; what it posts is in posted.md, where it posts in target.
function runStep(dir, name) {
  writeFileSync(join(dir, 'claude'), '#!/bin/bash\ncat "$DIR/answer.json"\n', { mode: 0o755 })
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/bash
echo "\${@:1:3}" > "$DIR/target"
if [ "$4" = --body-file ]; then cp "$5" "$DIR/posted.md"; else echo "$5" > "$DIR/posted.md"; fi
`,
    { mode: 0o755 },
  )
  return spawnSync('bash', ['-e', '-c', step(name).run], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      DIR: dir,
      RUNNER_TEMP: dir,
      GITHUB_STEP_SUMMARY: join(dir, 'step-summary'),
      GITHUB_SHA: 'dc868fa73a0b7750de13b33377a519c01f8889eb',
      GH_REPO: 'owner/repo',
      NUMBER: '16',
      RUN_URL,
    },
  })
}

function withAnswer(answer) {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer))
  return { dir, read: (name) => readFileSync(join(dir, name), 'utf8') }
}

const success = { subtype: 'success', is_error: false, result: '### Потребность\nТекст "ответа"' }

test('the agent gets the instruction, the issue gets the answer', () => {
  const { dir, read } = withAnswer(success)
  for (const name of ['Analyse the issue', 'Publish the analysis']) {
    const { status, stderr } = runStep(dir, name)
    assert.equal(status, 0, `${name}: ${stderr}`)
  }
  assert.match(read('prompt.md'), /Issue #16 has just been opened/)
  assert.match(read('prompt.md'), /gh issue list --state all --limit 500/)
  assert.equal(read('target'), 'issue comment 16\n')
  assert.match(read('posted.md'), /### Потребность\nТекст "ответа"\n/)
  assert.match(read('posted.md'), /dc868fa73a0b7750de13b33377a519c01f8889eb/)
  assert.ok(read('posted.md').includes(RUN_URL))
})

test('an answer that is not an analysis fails the step', () => {
  for (const change of [{ is_error: true }, { subtype: 'error_max_turns' }, { result: '' }]) {
    const { dir } = withAnswer({ ...success, ...change })
    assert.notEqual(runStep(dir, 'Analyse the issue').status, 0, JSON.stringify(change))
  }
  // With an error GitHub skips the next steps, except those that ask for a failure.
  assert.equal(step('Publish the analysis').if, undefined)
  assert.equal(step('Analyse the issue')['continue-on-error'], undefined)
})

test('the issue learns about a failure', () => {
  const { dir, read } = withAnswer(success)
  assert.equal(step('Report a failure').if, 'failure()')
  assert.equal(runStep(dir, 'Report a failure').status, 0)
  assert.equal(read('target'), 'issue comment 16\n')
  assert.match(read('posted.md'), /Разбор не удался/)
  assert.ok(read('posted.md').includes(RUN_URL))
})
