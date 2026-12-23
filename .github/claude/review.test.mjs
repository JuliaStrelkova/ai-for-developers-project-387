// Runs steps of .github/workflows/review.yml as they are written there, with a stand-in for gh.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { parse } from 'yaml'

const workflow = parse(readFileSync(new URL('../workflows/review.yml', import.meta.url), 'utf8'))
const script = (name) => workflow.jobs.review.steps.find((s) => s.name === name).run

// Answers an API request with response.json, through the --jq expression if there is one,
// and records what the step sends: the comment in the discussion and the review.
const gh = `#!/bin/bash
last="\${@: -1}"
case "$*" in
  "pr comment"*--body-file*) cp "$last" "$DIR/comment" ;;
  "pr comment"*) printf '%s' "$last" > "$DIR/comment" ;;
  *--input*) while [ "$1" != --input ]; do shift; done; cp "$2" "$DIR/review" ;;
  *--jq*) printf '%s\\n' "$@" > "$DIR/query"; jq "$last" "$DIR/response.json" ;;
  *) cat "$DIR/response.json" ;;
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

function publish(findings) {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  const patch = [
    '@@ -1,3 +1,4 @@ package main',
    ' line 1',
    '-old line 2',
    '+line 2',
    '+line 3',
    ' line 4',
    '@@ -20,2 +21,2 @@ func main() {',
    ' line 21',
    '-old line 22',
    '+line 22',
  ].join('\n')
  // --slurp gives a list of pages; a binary file has no patch.
  const pages = [[{ filename: 'main.go', patch }], [{ filename: 'logo.png' }]]
  const answer = { summary: 'Verdict', spec: '#13', scenarios: [], findings }
  writeFileSync(join(dir, 'gh'), gh, { mode: 0o755 })
  writeFileSync(join(dir, 'response.json'), JSON.stringify(pages))
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ structured_output: answer }))
  mkdirSync(join(dir, '.github/claude'), { recursive: true })
  copyFileSync(
    new URL('format-review.mjs', import.meta.url),
    join(dir, '.github/claude/format-review.mjs'),
  )
  const { status, stderr } = spawnSync('bash', ['-e', '-c', script('Publish the review')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      DIR: dir,
      RUNNER_TEMP: dir,
      GITHUB_STEP_SUMMARY: join(dir, 'step-summary'),
      GH_REPO: 'owner/repo',
      NUMBER: '15',
      HEAD_SHA: SHA,
      RUN_URL: 'https://example.com/run',
      RUN_NUMBER: '3',
      MAX_RUNS: '5',
    },
  })
  assert.equal(status, 0, stderr)
  const read = (name) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null
  return { comment: read('comment'), review: JSON.parse(read('review')) }
}

test('findings on lines of the diff become comments on lines, the discussion gets all of them', () => {
  const finding = (path, line) => ({ severity: 'major', path, line, text: `about ${path}:${line}` })
  const inDiff = [1, 2, 3, 4, 21, 22].map((line) => finding('main.go', line))
  const outside = [
    finding('main.go', 5),
    finding('main.go', 20),
    finding('main.go', 23),
    finding('main.go', null),
    finding('logo.png', 1),
    finding('other.go', 1),
    finding(null, null),
  ]
  const { comment, review } = publish([...inDiff, ...outside])

  assert.equal(review.commit_id, SHA)
  assert.equal(review.event, 'COMMENT')
  assert.deepEqual(
    review.comments,
    inDiff.map((f) => ({
      path: f.path,
      line: f.line,
      side: 'RIGHT',
      body: `**major**: ${f.text}`,
    })),
  )
  for (const f of [...inDiff, ...outside]) assert.ok(comment.includes(`: ${f.text}\n`), f.text)
  assert.match(comment, new RegExp(`Проверенный SHA: \`${SHA}\``))
  assert.match(comment, /Запуск 3 из 5, \[логи\]\(https:\/\/example\.com\/run\)/)
})

test('without findings on lines only the discussion gets a comment', () => {
  const { comment, review } = publish([])
  assert.equal(review, null)
  assert.match(comment, /Замечания: нет/)
  assert.match(comment, new RegExp(SHA))
})
