import { describe, expect, test } from 'claude-code/testing'

import { ANCHOR_WINDOW, pickAnchors, rankAnchors } from '../hooks/anchors'
import type { AnchorSource } from '../hooks/anchors'

const say = (text: string): AnchorSource => ({ text, toolUses: [] })
const run = (tool: string, input: Record<string, unknown>): AnchorSource => ({ text: '', toolUses: [{ tool, input }] })
const texts = (messages: readonly AnchorSource[]) => rankAnchors(messages).map(anchor => anchor.text)

describe('anchors', () => {
  test('each kind is picked up once it is seen twice', () => {
    const messages = [
      say('開分支 feature/member-import-level-class，PR #72 待上線，單號 #4821'),
      say('計畫檔 cozy-exploring-balloon.md；AlterRefund_20261117.sql 已交付，硬停等反向工程'),
      say('feature/member-import-level-class 上的 PR#72，#4821 要回填'),
      say('cozy-exploring-balloon.md 與 AlterRefund_20261117.sql 照舊，仍然硬停'),
    ]
    const ranked = rankAnchors(messages)
    const kinds = Object.fromEntries(ranked.map(anchor => [anchor.text, anchor.kind]))
    expect(kinds).toEqual({
      'feature/member-import-level-class': 'branch',
      'PR#72': 'pr',
      '#4821': 'redmine',
      'cozy-exploring-balloon.md': 'plan',
      'AlterRefund_20261117.sql': 'sql',
      硬停: 'state',
    })
  })

  test('a name seen once is left out, and one message counts each name once', () => {
    expect(texts([say('fix/one-off 只提到一次')])).toEqual([])
    expect(texts([say('fix/repeat fix/repeat fix/repeat')])).toEqual([])
  })

  test('a file written once counts as two mentions; one only read does not', () => {
    expect(texts([run('Write', { file_path: 'C:\\Users\\x\\.claude\\plans\\quiet-amber-fox.md' })])).toEqual([
      'quiet-amber-fox.md',
    ])
    expect(texts([run('Read', { file_path: '/repo/sql/Seed_20261118.sql' })])).toEqual([])
  })

  test('commands count as mentions, tool results do not', () => {
    const withResult = {
      text: '',
      toolUses: [{ tool: 'Bash', input: { command: 'git checkout -b hotfix/basic-lookup' }, text: 'hotfix/noise hotfix/noise' }],
    }
    expect(texts([withResult, say('目前在 hotfix/basic-lookup')])).toEqual(['hotfix/basic-lookup'])
  })

  test('PR numbers, issue numbers, entities, colours and folders are told apart', () => {
    const text = 'PR#12 和 PR 12、#1234、&#5678;、#12345a、src/fix/folder、#99'
    expect(texts([say(text), say(text)]).sort()).toEqual(['#1234', 'PR#12'].sort())
  })

  test('the most recent anchor comes first, then the most mentioned', () => {
    const messages = [say('fix/old fix/old'), say('fix/old'), say('PR#3'), say('PR#3 #2222'), say('#2222')]
    expect(texts(messages)).toEqual(['#2222', 'PR#3', 'fix/old'])
  })

  test(`only the last ${ANCHOR_WINDOW} messages are read`, () => {
    const old = [say('release/too-old'), say('release/too-old')]
    const filler = Array.from({ length: ANCHOR_WINDOW }, () => say('nothing here'))
    expect(texts([...old, ...filler])).toEqual([])
  })

  test('pickAnchors skips what the instructions already name, even spaced differently', () => {
    const messages = [say('PR#72 與 feature/x'), say('PR #72 與 feature/x')]
    expect(pickAnchors(messages, '保留：PR #72 待上線').map(anchor => anchor.text)).toEqual(['feature/x'])
  })

  test('pickAnchors stops at the limit and at the length budget', () => {
    const names = Array.from({ length: 12 }, (_, i) => `#${1000 + i}`)
    const messages = [say(names.join(' ')), say(names.join(' '))]
    expect(pickAnchors(messages, '').length).toBe(8)
    expect(pickAnchors(messages, '', 8, 12).length).toBe(2)
  })

  test('pickAnchors skips an anchor that does not fit and keeps the shorter ones after it', () => {
    const long = `feature/${'very-long-branch-name-'.repeat(2)}x`
    const messages = [say('#1001 #1002'), say('#1001 #1002'), say(long), say(long)]
    const picked = pickAnchors(messages, '', 8, 20).map(anchor => anchor.text)
    expect(picked).toEqual(['#1001', '#1002'])
  })
})
