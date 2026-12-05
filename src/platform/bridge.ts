import { evidenceIntent, type ActionIntent } from '../semantic/evidence'
import type { World, WorldEvent } from '../engine/world'
export type Save = {
  current: ReturnType<World['snapshot']>
  history: WorldEvent[]
  elapsed: number
}
export type ModelInput = { text: string; target: string; itemId: string | null }
export type ModelTransport = (request: ModelInput) => Promise<unknown>
export interface IPlatformBridge {
  identify(request: ModelInput): Promise<ActionIntent>
  save(data: Save): Promise<void>
  load(): Promise<Save | undefined>
  exportLogs(events: WorldEvent[], replay: Save['current']): void
}
export class WebPlatformBridge implements IPlatformBridge {
  constructor(private transport: ModelTransport) {}
  async identify(request: ModelInput) {
    return evidenceIntent.parse(await this.transport(request))
  }
  private async slot(
    mode: IDBTransactionMode,
    data?: Save,
  ): Promise<Save | undefined> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('qiaobu-m1', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('slots')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      return await new Promise<Save | undefined>((resolve, reject) => {
        const tx = db.transaction('slots', mode)
        const store = tx.objectStore('slots')
        const req = data ? store.put(data, 'manual') : store.get('manual')
        tx.oncomplete = () => resolve(data ? undefined : req.result)
        tx.onabort = () => reject(tx.error ?? Error('存档事务中断'))
      })
    } finally {
      db.close()
    }
  }
  async save(data: Save) {
    await this.slot('readwrite', data)
  }
  load() {
    return this.slot('readonly')
  }
  exportLogs(events: WorldEvent[], replay: Save['current']) {
    const data = {
      schemaVersion: 1,
      contentVersion: replay.contentVersion,
      events,
      replay,
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'qiaobu-' + events[0].sessionId + '.json'
    a.click()
    requestAnimationFrame(() => URL.revokeObjectURL(url))
  }
}
export class MockPlatformBridge extends WebPlatformBridge {
  constructor() {
    super(async (input) => {
      if (input.target !== 'clerk' || !/出示|提货联|凭证/.test(input.text))
        throw Error('未识别到举证意图')
      return {
        actionType: 'PRESENT_EVIDENCE',
        target: input.target,
        itemId: input.itemId,
      }
    })
  }
}
