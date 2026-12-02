import { test } from 'node:test'
import assert from 'node:assert/strict'
import { manualToObstacles, manualBlindRings, normalizeManual, minPoints, type ManualShape } from './irManual.ts'
import { OBST_BUILDING, OBST_TREE, OBST_WALL } from './irObstacles.ts'

const sq: [number, number][] = [
  [24, 120],
  [24, 120.01],
  [24.01, 120.01],
]
const shape = (over: Partial<ManualShape>): ManualShape => ({ id: 'a', name: '測', kind: 'building', heightM: 10, closed: true, pts: sq, ...over })

test('手畫障礙物 → 遮蔽物：面自動封口、線照種類給寬度、盲區不算遮蔽物', () => {
  const obs = manualToObstacles([
    shape({}),
    shape({ kind: 'wall', closed: false, heightM: 3 }),
    shape({ kind: 'tree', closed: false }),
    shape({ kind: 'blind', heightM: 0 }),
  ])
  assert.equal(obs.length, 3)
  assert.equal(obs[0].kind, OBST_BUILDING)
  assert.deepEqual(obs[0].rings![0][0], obs[0].rings![0][3], '面要封口')
  assert.deepEqual([obs[1].kind, obs[1].widthM], [OBST_WALL, 1])
  assert.deepEqual([obs[2].kind, obs[2].widthM], [OBST_TREE, 8])
})

test('手畫盲區 → 外環；點數不夠的不算', () => {
  const rings = manualBlindRings([shape({ kind: 'blind' }), shape({ kind: 'blind', pts: sq.slice(0, 2) })])
  assert.equal(rings.length, 1)
  assert.equal(rings[0].length, 4)
})

test('補預設：盲區一定是面、點數不夠回 null、高度夾在合理範圍、壞點丟掉', () => {
  assert.equal(normalizeManual({ kind: 'blind', closed: false, pts: sq })!.closed, true)
  assert.equal(normalizeManual({ kind: 'building', pts: sq.slice(0, 2) }), null, '面要 3 點')
  assert.ok(normalizeManual({ kind: 'wall', closed: false, pts: sq.slice(0, 2) }), '線 2 點就夠')
  assert.equal(normalizeManual({ kind: 'building', heightM: 9999, pts: sq })!.heightM, 500)
  assert.equal(normalizeManual({ kind: 'tree', pts: sq })!.heightM, 12, '沒填用該類預設')
  assert.equal(normalizeManual({ kind: 'blind', heightM: 30, pts: sq })!.heightM, 0)
  assert.equal(normalizeManual({ kind: 'building', pts: [...sq, [999, 1] as [number, number]] })!.pts.length, 3)
  assert.equal(minPoints(true), 3)
  assert.equal(minPoints(false), 2)
})
