import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../src/window/index.js', () => ({
  resolveWindow: vi.fn(),
  focusWindow: vi.fn(),
}))

const { resolveWindow, focusWindow } = await import('../../src/window/index.js')
const { daWindowFocus } = await import('../../src/tools/window-focus.js')

const NOTEPAD = { hwnd: 0x2001, pid: 77, title: 'notes.txt - Notepad', rect: { x: 0, y: 0, width: 800, height: 600 }, isVisible: true }

beforeEach(() => {
  vi.mocked(resolveWindow).mockReset().mockReturnValue(NOTEPAD)
  vi.mocked(focusWindow).mockReset().mockImplementation((hwnd, title, pid) => ({ hwnd, title, pid, foreground: true }))
})

describe('da_window_focus remembers windows found by title', () => {
  it('looks a title up once, then focuses the same window directly', async () => {
    const first = await daWindowFocus.handler({ title: 'Notepad', bringToTop: true })
    const second = await daWindowFocus.handler({ title: 'notepad', bringToTop: true })
    expect(first).toEqual(second)
    expect(resolveWindow).toHaveBeenCalledTimes(1)
    expect(focusWindow).toHaveBeenCalledTimes(2)
  })

  it('looks the title up again when the remembered window has closed', async () => {
    await daWindowFocus.handler({ title: 'Calculator', bringToTop: true })
    vi.mocked(focusWindow).mockImplementationOnce(() => {
      throw new Error('wmctrl -i -R 0x2001 exited with status 1')
    })
    await daWindowFocus.handler({ title: 'Calculator', bringToTop: true })
    expect(resolveWindow).toHaveBeenCalledTimes(2)
  })

  it('always looks up a focus by hwnd', async () => {
    await daWindowFocus.handler({ hwnd: 0x2001, bringToTop: true })
    await daWindowFocus.handler({ hwnd: 0x2001, bringToTop: true })
    expect(resolveWindow).toHaveBeenCalledTimes(2)
  })
})
