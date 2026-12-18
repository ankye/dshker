import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => undefined)
}))

vi.mock('electron', () => ({
  app: { getLocale: () => 'en-US' },
  BrowserWindow: { fromWebContents: () => ({}) },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  shell: { openExternal: electronMocks.openExternal }
}))

const { installWebviewPolicy } = await import('./security')
const { LOCAL_PARTITION, peerPartition } = await import('./p2p/partitions')

const serviceId = 'a'.repeat(12)
const pairA = '1'.repeat(12)
const pairB = '2'.repeat(12)
const loopback = 'http://127.0.0.1:51234/'

/** Drives one `will-attach-webview` decision and reports whether it was denied. */
function attach(params: Record<string, unknown>) {
  const contents = new EventEmitter() as EventEmitter & { setWindowOpenHandler?: unknown }
  installWebviewPolicy(contents as never, { attach: () => {} } as never)
  let denied = false
  const preferences: Record<string, unknown> = { preload: '/evil/preload.js' }
  contents.emit(
    'will-attach-webview',
    { preventDefault: () => (denied = true) },
    preferences,
    params
  )
  return { denied, preferences }
}

function attachGuest() {
  const contents = new EventEmitter()
  installWebviewPolicy(contents as never, { attach: () => {} } as never)
  let windowOpen: ((details: { url: string }) => { action: string }) | undefined
  const guest = new EventEmitter() as EventEmitter & {
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: string }) => void
  }
  guest.setWindowOpenHandler = (handler) => {
    windowOpen = handler
  }
  contents.emit('did-attach-webview', {}, guest)
  return {
    guest,
    openWindow(url: string) {
      if (windowOpen === undefined) throw new Error('missing window-open handler')
      return windowOpen({ url })
    }
  }
}

describe('run guest attach policy', () => {
  it('strips preload and forces isolation regardless of the requested value', () => {
    const { preferences } = attach({ src: loopback, partition: LOCAL_PARTITION })
    expect(preferences.preload).toBeUndefined()
    expect(preferences.nodeIntegration).toBe(false)
    expect(preferences.contextIsolation).toBe(true)
    expect(preferences.sandbox).toBe(true)
  })

  it('admits the Local partition and an allocated peer partition', () => {
    expect(attach({ src: loopback, partition: LOCAL_PARTITION }).denied).toBe(false)
    expect(attach({ src: loopback, partition: peerPartition(serviceId, pairA) }).denied).toBe(false)
  })

  it('admits an attach that names no partition, including Electron’s empty-string form', () => {
    expect(attach({ src: loopback }).denied).toBe(false)
    expect(attach({ src: loopback, partition: '' }).denied).toBe(false)
  })

  it('refuses a hand-written partition that this app never allocated', () => {
    for (const partition of [
      'persist:dsh-peer-not-a-real-digest',
      'persist:someone-else',
      'persist:',
      'dsh-peer-1234',
      42,
      null
    ])
      expect(attach({ src: loopback, partition }).denied, String(partition)).toBe(true)
  })

  it('still refuses a non-loopback source even with a valid partition', () => {
    expect(attach({ src: 'https://example.com/', partition: LOCAL_PARTITION }).denied).toBe(true)
  })

  it('keeps two computers in different partitions so cookies cannot be shared', () => {
    expect(peerPartition(serviceId, pairA)).not.toBe(peerPartition(serviceId, pairB))
    expect(attach({ src: loopback, partition: peerPartition(serviceId, pairB) }).denied).toBe(false)
  })

  it('hands guest external HTTP(S) links to the system browser without leaving loopback', async () => {
    electronMocks.openExternal.mockClear()
    const { guest, openWindow } = attachGuest()
    expect(openWindow('https://example.com/docs')).toEqual({ action: 'deny' })
    await Promise.resolve()
    expect(electronMocks.openExternal).toHaveBeenCalledWith('https://example.com/docs')

    let prevented = false
    guest.emit(
      'will-navigate',
      {
        preventDefault: () => {
          prevented = true
        }
      },
      'https://example.com/next'
    )
    expect(prevented).toBe(true)
    await Promise.resolve()
    expect(electronMocks.openExternal).toHaveBeenLastCalledWith('https://example.com/next')
  })

  it('keeps refused schemes and loopback navigation inside the guest', async () => {
    electronMocks.openExternal.mockClear()
    const { guest, openWindow } = attachGuest()
    expect(openWindow('file:///etc/passwd')).toEqual({ action: 'deny' })
    expect(openWindow('javascript:alert(1)')).toEqual({ action: 'deny' })
    let prevented = false
    guest.emit(
      'will-navigate',
      {
        preventDefault: () => {
          prevented = true
        }
      },
      loopback
    )
    await Promise.resolve()
    expect(prevented).toBe(false)
    expect(electronMocks.openExternal).not.toHaveBeenCalled()
  })
})
