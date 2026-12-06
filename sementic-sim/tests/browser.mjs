import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
const url = process.env.GAME_URL ?? 'http://127.0.0.1:3000'
const browser = await chromium.launch(
  process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
)
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 840 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/?seed=42&group=control')
  await page.getByText('E　河埠船工', { exact: true }).waitFor()
  await page.locator('canvas').waitFor()
  await page.screenshot({ path: await pathFor('opening.png') })
  const key = async (k, n = 1) => {
    for (let i = 0; i < n; i++) await page.keyboard.press(k)
  }
  const see = async (s) =>
    page.getByText(s, { exact: false }).first().waitFor({ timeout: 4000 })
  // All gameplay actions below go through the page's real keyboard input.
  const enter = async () => {
    await key('w', 2)
    await key('d', 6)
  }
  const back = async (x) => {
    await key('ArrowUp')
    await key('ArrowLeft', x - 3)
    await key('ArrowDown', 2)
    await key('e')
  }

  await page.getByRole('button', { name: '重试本轮' }).click()
  await page.getByRole('dialog', { name: '重试确认' }).waitFor()
  await key('d', 3)
  await key('e')
  await page.getByRole('button', { name: '继续游玩' }).click()
  await key('d', 4)
  await key('w', 2)
  await key('e')
  await see('再按 E 取联')
  await key('e')
  await key('s', 2)
  await key('d', 4)
  await key('e')
  await see('已抬闩')
  await enter()
  await key('d', 5)
  await key('s')
  await key('e')
  // Let this actual browser's grant expire while the player is inside the warehouse.
  await page.waitForTimeout(16000)
  await back(22)
  await see('货签不符')
  await page.getByRole('button', { name: '存档', exact: true }).click()
  await see('已存档')
  await page.reload()
  await page.locator('canvas').waitFor()
  await page.getByRole('button', { name: '读档', exact: true }).click()
  await see('已读档')
  await see('货签不符')
  await key('d', 8)
  await key('e')
  await see('已抬闩')
  await enter()
  await key('s')
  await key('e')
  await back(17)
  await see('委托完成')
  await key('e')
  await see('已收妥')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出事件 JSON' }).click()
  const file = await pathFor('E01-world.json')
  await (await download).saveAs(file)
  const { worldEvents: events, replaySnapshot: replay } = JSON.parse(await readFile(file, 'utf8'))
  const reproduced = await page.evaluate(async (snapshot) => {
    const { World } = await import('/src/engine/world.ts')
    return World.restore(snapshot).events
  }, replay)
  assert.deepEqual(reproduced, events)
  const seen = new Set()
  for (const event of events) {
    assert.ok(
      event.sessionId &&
        event.attemptId &&
        event.seed === 42 &&
        event.group === 'CONTROL' &&
        event.round === 1,
    )
    assert.ok(
      'before' in event && 'after' in event && Number.isInteger(event.tick),
    )
    assert.ok(
      !seen.has(event.eventId) &&
        event.upstreamEventIds.every((id) => seen.has(id)),
    )
    seen.add(event.eventId)
  }
  assert.equal(events.filter((e) => e.type === 'delivery.completed').length, 1)
  assert.equal(events.filter((e) => e.type === 'warehouse.entered').length, 2)
  const expired = events.findIndex((e) => e.type === 'permit.expired')
  assert.ok(
    expired > 0 && expired < events.findIndex((e) => e.type === 'latch.pushed'),
  )
  assert.ok(
    events.some(
      (e) =>
        e.type === 'delivery.checked' && e.after.message.includes('货签不符'),
    ),
  )
  // Exercise the stage 2/3 view slots on the same engine clock without enabling those mechanics.
  const modalChecks = await page.evaluate(async () => {
    const { PanelHost } = await import('/src/engine/panel-host.tsx')
    const { GameClock } = await import('/src/semantic/state.ts')
    const clock = new GameClock()
    const host = new PanelHost(() => clock)
    const nextPaint = () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      )
    try {
      host.action({ visible: true, targetName: '输入测试', onClose() {} })
      await nextPaint()
      clock.advance(10)
      const inputPaused =
        clock.tick === 0 && !!document.querySelector('dialog[open] :is(input, textarea)')
      host.law({
        visible: true,
        quoteEcho: { templateTitle: '通行', canAfford: true, costSeals: 2 },
        onClose() {},
      })
      await nextPaint()
      clock.advance(10)
      const quotePaused =
        clock.tick === 0 &&
        document.querySelector('dialog[open]').textContent.includes('确认')
      host.close()
      clock.advance()
      return inputPaused && quotePaused && clock.tick === 1
    } finally {
      host.dispose()
    }
  })
  assert.ok(
    modalChecks,
    'input and confirmation must suspend and release the engine clock',
  )
  assert.deepEqual(errors, [])
  console.log(
    'E01 keyboard, IndexedDB reload, JSON download passed:',
    events.length,
    'events',
  )
} finally {
  await browser.close()
}
async function pathFor(name) {
  await mkdir('artifacts', { recursive: true })
  return 'artifacts/' + name
}
