// Anchors: the exact names a compact must not lose (branches, PRs, plan and SQL files, hold states,
// issue numbers). Measured on 140 real compacts: an anchor the /compact instructions named survived in
// the summary 94% of the time, one they did not name 64-67%. So the mod names them itself.

export type AnchorKind = 'branch' | 'pr' | 'plan' | 'sql' | 'state' | 'redmine'

export type Anchor = { text: string; kind: AnchorKind }

/** The part of a SessionMessage the extraction reads. Tool results are left out on purpose: search output is noise. */
export type AnchorSource = {
  text: string
  toolUses: readonly { tool: string; input: Readonly<Record<string, unknown>> }[]
}

/** Same window the measurement used. */
export const ANCHOR_WINDOW = 150
const MIN_COUNT = 2
const DEFAULT_LIMIT = 8
const DEFAULT_MAX_CHARS = 400
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

const basename = (path: string) => path.split(/[\\/]/).pop() ?? path

const PATTERNS: readonly (readonly [AnchorKind, RegExp, (match: RegExpExecArray) => string])[] = [
  // Not after a path segment: src/fix/foo is a folder, not a branch.
  [
    'branch',
    /(?<![\w/.-])(?:feature|feat|fix|hotfix|bugfix|release|chore|refactor|docs)\/[A-Za-z0-9._-]+/g,
    m => m[0].replace(/[.-]+$/, ''),
  ],
  ['pr', /\bPR\s?#?(\d{1,5})\b/gi, m => `PR#${m[1]}`],
  // Plan mode names plan files with three to six random words.
  ['plan', /(?<![\w.-])[a-z0-9]+(?:-[a-z0-9]+){2,5}\.md\b/g, m => m[0]],
  ['sql', /(?<![\w.-])[A-Za-z0-9_-]+\.sql\b/g, m => m[0]],
  ['state', /硬停|等(?:待)?(?:使用者)?(?:執行|完成)?(?:SQL|反向工程)|反向工程完成|待併|待上線|待部署/g, m => m[0]],
  // An issue number, not a PR number, an HTML entity (&#1234;) or a hex colour.
  ['redmine', /(?<!PR\s?)(?<![\w#&])#(\d{3,6})(?![\w])/g, m => `#${m[1]}`],
]

type Tally = { kind: AnchorKind; count: number; last: number }

function tallyText(tallies: Map<string, Tally>, text: string, weight: number, position: number) {
  const seen = new Set<string>()
  for (const [kind, pattern, normalize] of PATTERNS) {
    pattern.lastIndex = 0
    for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
      const anchor = normalize(m)
      // Count each anchor once per source, so one long message cannot vouch for itself.
      if (seen.has(anchor)) {
        continue
      }
      seen.add(anchor)
      const tally = tallies.get(anchor) ?? { kind, count: 0, last: -1 }
      tally.count += weight
      tally.last = Math.max(tally.last, position)
      tallies.set(anchor, tally)
    }
  }
}

/** Every anchor seen at least twice in the last ANCHOR_WINDOW messages, most recent first. */
export function rankAnchors(messages: readonly AnchorSource[]): Anchor[] {
  const tallies = new Map<string, Tally>()
  const window = messages.slice(-ANCHOR_WINDOW)
  window.forEach((message, position) => {
    tallyText(tallies, message.text, 1, position)
    for (const use of message.toolUses) {
      const command = use.input.command
      if (typeof command === 'string') {
        tallyText(tallies, command, 1, position)
      }
      const path = use.input.file_path
      if (typeof path === 'string') {
        // A file the session wrote is the work itself: one write counts as two mentions.
        tallyText(tallies, basename(path), WRITE_TOOLS.has(use.tool) ? 2 : 1, position)
      }
    }
  })
  return [...tallies.entries()]
    .filter(([, tally]) => tally.count >= MIN_COUNT)
    .sort(([, a], [, b]) => b.last - a.last || b.count - a.count)
    .map(([text, tally]) => ({ text, kind: tally.kind }))
}

const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '')

/**
 * The anchors to name after `instructions`: those the instructions do not already name,
 * at most `limit`, and no more than `maxChars` characters in all.
 */
export function pickAnchors(
  messages: readonly AnchorSource[],
  instructions: string,
  limit = DEFAULT_LIMIT,
  maxChars = DEFAULT_MAX_CHARS,
): Anchor[] {
  const named = squash(instructions)
  const picked: Anchor[] = []
  let length = 0
  for (const anchor of rankAnchors(messages)) {
    if (named.includes(squash(anchor.text))) {
      continue
    }
    if (picked.length >= limit) {
      break
    }
    // Skip, don't stop: one long branch or SQL path must not keep every shorter anchor after it out.
    // With `break` here, 18 tailored compacts (2026-11-18 to 12-04) named 1-3 anchors each while ~5.4
    // were present, and unnamed anchors survived only 41% of the time against 100% for named ones.
    if (length + anchor.text.length > maxChars) {
      continue
    }
    picked.push(anchor)
    length += anchor.text.length + 1
  }
  return picked
}
