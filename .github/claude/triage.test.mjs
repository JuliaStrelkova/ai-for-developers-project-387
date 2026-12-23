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

test('issues wait for each other and none is lost', () => {
  assert.deepEqual(workflow.concurrency, { group: 'triage', queue: 'max' })
})

test('an analysis that runs out of time fails its step, so that the failure is reported', () => {
  assert.ok(step('Analyse the issue')['timeout-minutes'] < job['timeout-minutes'])
})

test('the agent gets the instruction, the issue gets the answer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  const answer = { subtype: 'success', is_error: false, result: '### Потребность\nТекст "ответа"' }
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer))
  writeFileSync(join(dir, 'claude'), '#!/bin/bash\ncat "$DIR/answer.json"\n', { mode: 0o755 })
  writeFileSync(
    join(dir, 'gh'),
    '#!/bin/bash\necho "${@:1:3}" > "$DIR/target"; cp "${@: -1}" "$DIR/posted.md"\n',
    { mode: 0o755 },
  )
  for (const name of ['Analyse the issue', 'Publish the analysis']) {
    const { status, stderr } = spawnSync('bash', ['-e', '-c', step(name).run], {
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
        RUN_URL: 'https://example.com/run',
      },
    })
    assert.equal(status, 0, `${name}: ${stderr}`)
  }
  const read = (name) => readFileSync(join(dir, name), 'utf8')
  assert.match(read('prompt.md'), /Issue #16 has just been opened/)
  assert.equal(read('target'), 'issue comment 16\n')
  assert.match(read('posted.md'), /### Потребность\nТекст "ответа"\n/)
  assert.match(read('posted.md'), /dc868fa73a0b7750de13b33377a519c01f8889eb/)
  assert.match(read('posted.md'), /https:\/\/example\.com\/run/)
})
