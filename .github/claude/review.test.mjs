// Runs steps of .github/workflows/review.yml as they are written there, with a stand-in for gh.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { parse } from 'yaml'

const workflow = parse(readFileSync(new URL('../workflows/review.yml', import.meta.url), 'utf8'))
const script = (name) => workflow.jobs.review.steps.find((s) => s.name === name).run

// Answers an API request with response.json through the --jq expression of the step and records comments.
const gh = `#!/bin/bash
case "$1" in
  api) printf '%s\\n' "$@" > "$DIR/query"; jq "\${@: -1}" "$DIR/response.json" ;;
  pr) printf '%s' "\${@: -1}" > "$DIR/comment" ;;
esac
`

const SHA = '4f955669705f1a61ab727b885f0c47a31844bd17'
const RUN_ID = 100
const run = (id, conclusion, run_attempt = 1) => ({ id, conclusion, run_attempt })

function checkLimit(history, attempt = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  writeFileSync(join(dir, 'gh'), gh, { mode: 0o755 })
  writeFileSync(join(dir, 'response.json'), JSON.stringify({ workflow_runs: history }))
  writeFileSync(join(dir, 'output'), '')
  const { status, stdout, stderr } = spawnSync(
    'bash',
    ['-e', '-c', script('Check the run limit')],
    {
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        DIR: dir,
        GITHUB_OUTPUT: join(dir, 'output'),
        GITHUB_RUN_ID: String(RUN_ID),
        GITHUB_RUN_ATTEMPT: String(attempt),
        GH_REPO: 'owner/repo',
        NUMBER: '15',
        HEAD_SHA: SHA,
        RUN_URL: 'https://example.com/run',
        BRANCH: 'feature',
        CREATED_AT: '2026-12-23T00:00:00Z',
        MAX_RUNS: String(workflow.env.MAX_RUNS),
      },
    },
  )
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '')
  return {
    status,
    stdout,
    stderr,
    output: read('output'),
    comment: read('comment'),
    query: read('query'),
  }
}

test('the fifth run passes: cancelled, failed and repeated runs count, skipped ones do not', () => {
  const history = [
    run(RUN_ID, null),
    run(1, 'cancelled', 2),
    run(2, 'failure'),
    run(3, 'skipped'),
    run(4, 'success'),
  ]
  const result = checkLimit(history)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.output, 'number=5\n')
  assert.equal(result.comment, '')
  assert.match(result.query, /^branch=feature$/m)
  assert.match(result.query, /^created=>=2026-12-23T00:00:00Z$/m)
})

test('the sixth run is refused with the reason, the SHA and the logs', () => {
  const history = [run(RUN_ID, null), ...[1, 2, 3, 4, 5].map((id) => run(id, 'success'))]
  const result = checkLimit(history)
  assert.equal(result.status, 1)
  assert.equal(result.output, '')
  assert.match(result.stdout, new RegExp(`::error::.*исчерпан предел.*${SHA}`))
  assert.match(result.comment, /исчерпан предел: 5 запусков на PR/)
  assert.match(result.comment, new RegExp(SHA))
  assert.match(result.comment, /https:\/\/example\.com\/run/)
})

test('repeating a run counts too', () => {
  const history = [run(RUN_ID, null, 2), ...[1, 2, 3, 4].map((id) => run(id, 'success'))]
  assert.equal(checkLimit(history, 1).status, 0)
  assert.equal(checkLimit(history, 2).status, 1)
})

test('the limit is checked before the model is called', () => {
  const names = workflow.jobs.review.steps.map((s) => s.name)
  assert.ok(names.indexOf('Check the run limit') < names.indexOf('Run the reviewer'))
})

test('instructions of the pull request do not reach the reviewer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  const write = (path) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), 'x')
  }
  const removed = [
    'pr/CLAUDE.md',
    'pr/AGENTS.md',
    'pr/a/CLAUDE.local.md',
    'pr/a/.claude/rules/r.md',
  ]
  const kept = [
    'CLAUDE.md',
    'AGENTS.md',
    'pr/README.md',
    'pr/a/main.go',
    'pr/.github/claude/settings.json',
  ]
  for (const path of [...removed, ...kept]) write(path)
  const { status } = spawnSync(
    'bash',
    ['-e', '-c', script('Remove the instructions of the pull request')],
    {
      cwd: dir,
    },
  )
  assert.equal(status, 0)
  assert.deepEqual(
    removed.filter((path) => existsSync(join(dir, path))),
    [],
  )
  assert.deepEqual(
    kept.filter((path) => !existsSync(join(dir, path))),
    [],
  )
})

test('the prompt has the criteria and only comments of trusted authors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  const comment = (author_association, login) => ({
    author_association,
    user: { login },
    body: `text of ${login}`,
  })
  const comments = [
    comment('OWNER', 'owner'),
    comment('MEMBER', 'member'),
    comment('COLLABORATOR', 'collaborator'),
    comment('NONE', 'github-actions[bot]'),
    comment('NONE', 'stranger'),
    comment('CONTRIBUTOR', 'contributor'),
    comment('NONE', 'other[bot]'),
  ]
  writeFileSync(join(dir, 'gh'), gh, { mode: 0o755 })
  writeFileSync(
    join(dir, 'claude'),
    `#!/bin/bash\necho '{"subtype":"success","is_error":false,"structured_output":{}}'\n`,
    { mode: 0o755 },
  )
  writeFileSync(join(dir, 'response.json'), JSON.stringify(comments))
  writeFileSync(join(dir, 'REVIEW.md'), 'criteria of the base branch')
  mkdirSync(join(dir, '.github/claude'), { recursive: true })
  writeFileSync(join(dir, '.github/claude/review-schema.json'), '{}')

  const { status, stderr } = spawnSync('bash', ['-e', '-c', script('Run the reviewer')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      DIR: dir,
      RUNNER_TEMP: dir,
      GH_REPO: 'owner/repo',
      NUMBER: '15',
      HEAD_SHA: SHA,
    },
  })
  assert.equal(status, 0, stderr)
  const prompt = readFileSync(join(dir, 'prompt.md'), 'utf8')
  assert.match(prompt, /criteria of the base branch/)
  assert.deepEqual(
    [...prompt.matchAll(/text of ([\w[\]-]+)/g)].map((m) => m[1]),
    ['owner', 'member', 'collaborator', 'github-actions[bot]'],
  )
})

test('a review that runs out of time fails its step, so that the failure is reported', () => {
  const { steps, 'timeout-minutes': limit } = workflow.jobs.review
  const step = steps.find((s) => s.name === 'Run the reviewer')
  assert.ok(step['timeout-minutes'] < limit)
})
