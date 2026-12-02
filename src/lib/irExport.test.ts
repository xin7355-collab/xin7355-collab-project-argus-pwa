import { test } from 'node:test'
import assert from 'node:assert/strict'
import { coverageKml } from './irExport.ts'

test('KML：經度在前、環有封口、名字裡的特殊字元會轉義', () => {
  const kml = coverageKml(
    '紅外線涵蓋 <測試>',
    [
      {
        name: '東石 & 站',
        lat: 23.45,
        lng: 120.15,
        outline: [
          [23.45, 120.15],
          [23.46, 120.15],
          [23.46, 120.16],
        ],
        note: '熱像',
      },
    ],
    [
      { id: 'a', name: '新倉庫', kind: 'building', heightM: 12, closed: true, pts: [[23.4, 120.1], [23.4, 120.11], [23.41, 120.11]] },
      { id: 'b', name: '圍牆', kind: 'wall', heightM: 3, closed: false, pts: [[23.4, 120.1], [23.41, 120.1]] },
    ],
  )
  assert.match(kml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/)
  assert.match(kml, /<name>紅外線涵蓋 &lt;測試&gt;<\/name>/)
  assert.match(kml, /<name>東石 &amp; 站<\/name>/)
  assert.match(kml, /<Point><coordinates>120\.150000,23\.450000,0<\/coordinates><\/Point>/, '經度在前')
  const ring = kml.match(/涵蓋範圍<\/name>.*?<coordinates>(.*?)<\/coordinates>/)![1].split(' ')
  assert.equal(ring.length, 4)
  assert.equal(ring[0], ring[3], '環要封口')
  assert.match(kml, /建物：新倉庫（12 m）/)
  assert.match(kml, /<LineString><coordinates>120\.100000,23\.400000,0 120\.100000,23\.410000,0<\/coordinates><\/LineString>/, '線不封口')
  assert.match(kml, /<\/Document><\/kml>$/)
})

test('KML：這個鏡頭這站沒有（外框是空的）就只放站台點，不放多邊形', () => {
  const kml = coverageKml('t', [{ name: 'A', lat: 23, lng: 120, outline: [], note: '' }], [])
  assert.ok(!kml.includes('<Polygon>'))
  assert.match(kml, /<Point>/)
})
