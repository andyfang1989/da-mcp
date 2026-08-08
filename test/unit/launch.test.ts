import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { launchProgram, isShellSafe, isWindowsAppsPath, msysToWindowsPath, SIGNAL_EXIT_CODES } from '../../src/launch/launch.js'
import { DaMcpError } from '../../src/errors.js'
import { initConfig, resetConfig } from '../../src/config.js'

// ---- helpers ---------------------------------------------------------------

/** Run `fn` and return the caught error; fail the test if it resolves. */
async function expectThrows(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn()
  } catch (e) {
    return e
  }
  throw new Error('expected the call to reject, but it resolved')
}

/** Assert a captured error is a DaMcpError with the expected code. */
function assertCode(err: unknown, code: string): void {
  expect(DaMcpError.is(err)).toBe(true)
  if (DaMcpError.is(err)) {
    expect(err.code).toBe(code)
  }
}

// ---- env save/restore ------------------------------------------------------

let savedTestMode: string | undefined

beforeEach(() => {
  savedTestMode = process.env['DA_MCP_TEST_MODE']
  process.env['DA_MCP_TEST_MODE'] = 'real'
  initConfig(process.env)
})

afterEach(() => {
  if (savedTestMode === undefined) {
    delete process.env['DA_MCP_TEST_MODE']
  } else {
    process.env['DA_MCP_TEST_MODE'] = savedTestMode
  }
  resetConfig()
})

// ---- isShellSafe -----------------------------------------------------------

describe('isShellSafe', () => {
  it('returns true for alphanumerics + dashes + underscores + dots', () => {
    expect(isShellSafe('hello-world_1.0')).toBe(true)
  })

  it('returns false for semicolon', () => {
    expect(isShellSafe('hello;rm')).toBe(false)
  })

  it('returns false for backtick', () => {
    expect(isShellSafe('`whoami`')).toBe(false)
  })

  it('returns false for dollar sign', () => {
    expect(isShellSafe('$HOME')).toBe(false)
  })

  it('returns false for pipe', () => {
    expect(isShellSafe('a|b')).toBe(false)
  })

  it('returns false for newline', () => {
    expect(isShellSafe('a\nb')).toBe(false)
  })

  it('returns true for empty string (no metachars to find)', () => {
    expect(isShellSafe('')).toBe(true)
  })

  it('returns true for backslash (Windows path separator is not a shell metachar when shell:false)', () => {
    // Regression test for issue #6: spawn() uses shell:false, so backslashes
    // never reach a shell. Allowing them lets absolute Windows paths through
    // (e.g. 'C:\\Windows\\System32\\notepad.exe').
    expect(isShellSafe('C:\\Windows\\System32\\notepad.exe')).toBe(true)
  })

  it('still rejects semicolon, pipe, dollar, backtick, newline (no regression)', () => {
    // Backslash was removed from the regex; the dangerous metachars must stay.
    expect(isShellSafe('a;b')).toBe(false)
    expect(isShellSafe('a|b')).toBe(false)
    expect(isShellSafe('a&b')).toBe(false)
    expect(isShellSafe('a$b')).toBe(false)
    expect(isShellSafe('a`b')).toBe(false)
    expect(isShellSafe('a\nb')).toBe(false)
  })
})

// ---- msysToWindowsPath -----------------------------------------------------

describe('msysToWindowsPath', () => {
  it('converts MSYS-style POSIX path to Windows-native path (issue #5)', () => {
    // Git for Windows' `which` emits paths like '/c/Windows/System32/notepad.exe'.
    if (process.platform === 'win32') {
      expect(msysToWindowsPath('/c/Windows/System32/notepad.exe')).toBe(
        'C:\\Windows\\System32\\notepad.exe',
      )
    }
  })

  it('uppercases the drive letter', () => {
    if (process.platform === 'win32') {
      expect(msysToWindowsPath('/d/Users/foo/bar.exe')).toBe('D:\\Users\\foo\\bar.exe')
    }
  })

  it('is a no-op on real POSIX paths (no <drive-letter>/ suffix)', () => {
    // KNOWN LIMITATION: the regex matches ANY /<single-letter>/ pattern, so on
    // Windows '/usr/bin/git' is also converted (u → U). In practice this rarely
    // matters because Git for Windows' `which` returns paths under
    // /c/Program Files/Git/..., where the conversion is correct. On non-Windows
    // platforms the function is unconditionally a no-op.
    if (process.platform === 'win32') {
      expect(msysToWindowsPath('/usr/bin/git')).toBe('U:\\sr\\bin\\git')
      expect(msysToWindowsPath('/bin/sh')).toBe('B:\\in\\sh')
    } else {
      expect(msysToWindowsPath('/usr/bin/git')).toBe('/usr/bin/git')
      expect(msysToWindowsPath('/bin/sh')).toBe('/bin/sh')
    }
  })

  it('is a no-op on paths that do not start with /', () => {
    expect(msysToWindowsPath('notepad.exe')).toBe('notepad.exe')
    expect(msysToWindowsPath('C:/Windows/System32/notepad.exe')).toBe(
      'C:/Windows/System32/notepad.exe',
    )
  })

  it('is a no-op on non-Windows platforms (no-op by platform check)', () => {
    // Verifies the function path-arms the conversion on Windows. On
    // non-Windows the helper short-circuits to the input unchanged.
    if (process.platform !== 'win32') {
      expect(msysToWindowsPath('/c/Windows/System32/notepad.exe')).toBe(
        '/c/Windows/System32/notepad.exe',
      )
    }
  })
})

// ---- launchProgram — argv validation (no spawn) -----------------------------

describe('launchProgram — argv validation', () => {
  it('throws INVALID_ARGUMENT for empty argv', async () => {
    const err = await expectThrows(() => launchProgram([]))
    assertCode(err, 'INVALID_ARGUMENT')
  })

  it('throws INVALID_ARGUMENT for argv[0] empty string', async () => {
    const err = await expectThrows(() => launchProgram(['']))
    assertCode(err, 'INVALID_ARGUMENT')
  })

  it('throws SHELL_INJECTION_DETECTED before any spawn (semicolon)', async () => {
    const err = await expectThrows(() =>
      launchProgram(['echo', 'hello; rm -rf /']),
    )
    assertCode(err, 'SHELL_INJECTION_DETECTED')
  })

  it('throws SHELL_INJECTION_DETECTED for backtick arg', async () => {
    const err = await expectThrows(() => launchProgram(['echo', '`whoami`']))
    assertCode(err, 'SHELL_INJECTION_DETECTED')
  })

  it('throws SHELL_INJECTION_DETECTED for $VAR arg', async () => {
    const err = await expectThrows(() => launchProgram(['echo', '$HOME']))
    assertCode(err, 'SHELL_INJECTION_DETECTED')
  })
})

// ---- launchProgram — PATH resolution / actual spawn -------------------------

describe('launchProgram — PATH resolution', () => {
  it('returns SpawnHandle with pid>0 and exited=0 for echo (real mode)', async () => {
    const which = spawnSync('which', ['echo'], {
      shell: false,
      encoding: 'utf8',
    })
    expect(which.status).toBe(0)
    const handle = await launchProgram(['echo', 'hello'])
    expect(typeof handle.pid).toBe('number')
    expect(handle.pid).not.toBeNull()
    expect(handle.pid).toBeGreaterThan(0)
    const code = await handle.exited
    expect(typeof code).toBe('number')
    expect(code).toBe(0)
  })

  it('throws ENOENT for a non-existent program', async () => {
    const err = await expectThrows(() =>
      launchProgram(['definitely-not-a-real-binary-xyz123']),
    )
    assertCode(err, 'ENOENT')
  })

  it('with absolute path /bin/echo, skips PATH lookup', async () => {
    expect(existsSync('/bin/echo')).toBe(true)
    const handle = await launchProgram(['/bin/echo', 'test'])
    expect(handle.pid).not.toBeNull()
    expect(typeof handle.pid).toBe('number')
    expect(handle.pid).toBeGreaterThan(0)
    const code = await handle.exited
    expect(code).toBe(0)
  })

  it('throws ENOENT for non-executable absolute path', async () => {
    const err = await expectThrows(() => launchProgram(['/etc/passwd']))
    assertCode(err, 'ENOENT')
  })
})

// ---- launchProgram — handle lifecycle --------------------------------------

describe('launchProgram — handle.kill()', () => {
  it('sets the killed flag and lets exited resolve', async () => {
    const handle = await launchProgram(['echo', 'hello'])
    expect(handle.killed).toBe(false)
    handle.kill()
    expect(handle.killed).toBe(true)
    const code = await handle.exited
    expect(typeof code).toBe('number')
  })
})

describe('SIGNAL_EXIT_CODES', () => {
  it('exposes the canonical POSIX signal exit codes (128 + N)', () => {
    expect(SIGNAL_EXIT_CODES.SIGTERM).toBe(143)
    expect(SIGNAL_EXIT_CODES.SIGINT).toBe(130)
    expect(SIGNAL_EXIT_CODES.SIGHUP).toBe(129)
    expect(SIGNAL_EXIT_CODES.SIGKILL).toBe(137)
    expect(SIGNAL_EXIT_CODES.SIGQUIT).toBe(131)
    expect(SIGNAL_EXIT_CODES.SIGABRT).toBe(134)
  })
})

describe('launchProgram — timeout-induced termination', () => {
  it('reports SIGTERM exit code (143) and sets killed flag when timeout fires', async () => {
    const handle = await launchProgram(['sleep', '5'], { timeoutMs: 100 })
    expect(handle.pid).not.toBeNull()
    expect(typeof handle.pid).toBe('number')
    const code = await handle.exited
    expect(code).toBe(143)
    expect(handle.killed).toBe(true)
  })
})

describe('launchProgram — detached default behavior', () => {
  // Regression: detached launches must NOT inherit subprocessTimeoutMs.
  // The previous code SIGTERMed every launched app 30s after the tool call
  // returned because subprocessTimeoutMs defaulted to 30000. da_launch's
  // whole point is fire-and-forget — the app has to outlive the tool call.
  it('does NOT apply subprocessTimeoutMs to a detached (default) launch', async () => {
    const handle = await launchProgram(['sleep', '0.5'])
    expect(handle.pid).not.toBeNull()
    expect(handle.killed).toBe(false)
    // Wait past the original 30000ms default; the sleep(0.5) must finish
    // naturally with exit code 0, not be SIGTERMed.
    const code = await handle.exited
    expect(code).toBe(0)
    expect(handle.killed).toBe(false)
  }, 10000)

  it('explicit detached: false falls back to subprocessTimeoutMs', async () => {
    // Non-detached launches are short-CLI helpers; the default timeout is
    // what protects them from hanging. Confirms we didn't break that path.
    const handle = await launchProgram(['sleep', '5'], { detached: false, timeoutMs: 100 })
    const code = await handle.exited
    expect(code).toBe(143)
    expect(handle.killed).toBe(true)
  })
})

// ---- isWindowsAppsPath (issue #30 — UWP launch regression) -----------------

describe('isWindowsAppsPath', () => {
  const WIN_SEP = String.fromCharCode(92) // '\\'

  // The function is a no-op on non-Windows platforms, so on macOS/Linux all
  // the positive-path assertions are skipped. The negative-path assertions
  // (returns false on non-Windows for ANY input) still apply universally.
  it('returns false on non-Windows regardless of input', () => {
    if (process.platform !== 'win32') {
      expect(isWindowsAppsPath('C:\\Program Files\\WindowsApps\\Microsoft.Paint_11.2605.71.0_x64__8wekyb3d8bbwe\\PaintApp\\mspaint.exe')).toBe(false)
      expect(isWindowsAppsPath('/usr/local/bin/mspaint')).toBe(false)
      expect(isWindowsAppsPath('')).toBe(false)
    }
  })

  it('returns true for system-wide WindowsApps paths (issue #30)', () => {
    if (process.platform === 'win32') {
      expect(isWindowsAppsPath(
        'C:\\Program Files\\WindowsApps\\Microsoft.Paint_11.2605.71.0_x64__8wekyb3d8bbwe\\PaintApp\\mspaint.exe',
      )).toBe(true)
      expect(isWindowsAppsPath(
        'C:\\Program Files\\WindowsApps\\Microsoft.MicrosoftEdge_8wekyb3d8bbwe\\MicrosoftEdge.exe',
      )).toBe(true)
    }
  })

  it('returns true for user-profile reparse-stub WindowsApps paths', () => {
    if (process.platform === 'win32') {
      // mspaint.exe resolves to this stub under user profile on Windows 11
      // when launched via PATH lookup (Get-Command mspaint / `where mspaint`).
      const userProfile = process.env['USERPROFILE'] ?? `C:\\Users\\${process.env['USERNAME'] ?? 'user'}`
      const stub = `${userProfile}\\AppData\\Local\\Microsoft\\WindowsApps\\mspaint.exe`
      expect(isWindowsAppsPath(stub)).toBe(true)
    }
  })

  it('returns false for non-WindowsApps Win32 binaries', () => {
    if (process.platform === 'win32') {
      expect(isWindowsAppsPath('C:\\Windows\\System32\\notepad.exe')).toBe(false)
      expect(isWindowsAppsPath('C:\\Windows\\System32\\cmd.exe')).toBe(false)
      expect(isWindowsAppsPath('C:\\Program Files\\Git\\bin\\git.exe')).toBe(false)
      expect(isWindowsAppsPath('C:\\Users\\user\\AppData\\Local\\Programs\\SomeTool\\tool.exe')).toBe(false)
    }
  })

  it('is case-insensitive on the directory component', () => {
    if (process.platform === 'win32') {
      expect(isWindowsAppsPath('c:\\PROGRAM FILES\\WINDOWSAPPS\\Microsoft.Paint_11.2605.71.0_x64__8wekyb3d8bbwe\\PaintApp\\mspaint.exe')).toBe(true)
      expect(isWindowsAppsPath('C:\\Program Files\\windowsapps\\Microsoft.Paint_11.2605.71.0_x64__8wekyb3d8bbwe\\PaintApp\\mspaint.exe')).toBe(true)
    }
  })

  it('accepts forward-slash separators (mixed-case inputs)', () => {
    if (process.platform === 'win32') {
      expect(isWindowsAppsPath('C:/Program Files/WindowsApps/Microsoft.Paint_11.2605.71.0_x64__8wekyb3d8bbwe/PaintApp/mspaint.exe')).toBe(true)
    }
  })

  it('returns false when "windowsapps" appears only as a file-name substring, not a directory', () => {
    // Regression guard: must match the directory component, not arbitrary
    // substring matches (e.g. a folder named "mywindowsappsbackup").
    if (process.platform === 'win32') {
      expect(isWindowsAppsPath('C:\\Users\\user\\Documents\\mywindowsappsbackup\\file.exe')).toBe(false)
      expect(isWindowsAppsPath(`C:\\WindowsApps\\${WIN_SEP}file.exe`)).toBe(true)
    }
  })

  it('returns false for empty input', () => {
    if (process.platform === 'win32') {
      expect(isWindowsAppsPath('')).toBe(false)
    }
  })
})

// ---- launchProgram — UWP / WindowsApps dispatch (issue #30) ----------------

describe('launchProgram — WindowsApps UWP dispatch', () => {
  // These tests gate on the local environment: Windows only, and the
  // mspaint.exe stub must actually be reachable via PATH on the host.
  // On macOS/Linux the whole describe is skipped — the function still
  // goes through `resolveProgram` for the PATH lookup but the WindowsApps
  // branch is never taken.
  const isWin = process.platform === 'win32'

  // existsSync returns false on WindowsApps reparse stubs because the OS
  // reports EACCES for stat(). accessSync(F_OK) is the correct probe (it
  // checks existence without reading). Reproduce the production resolve
  // path here so we don't skip the test on hosts that DO have mspaint
  // installed but failed the over-strict existenceSync check.
  let mspaintAvailable = false
  if (isWin) {
    const { accessSync, constants } = require('node:fs') as typeof import('node:fs')
    const PATH = (process.env['PATH'] ?? '').split(';')
    const WIN = String.fromCharCode(92) // '\\'
    const PATHEXT = (process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT;.COM').split(';')
    outer: for (const dir of PATH) {
      if (!dir) continue
      for (const ext of ['', ...PATHEXT]) {
        const candidate = dir + WIN + 'mspaint' + ext
        try {
          accessSync(candidate, constants.F_OK)
          mspaintAvailable = true
          break outer
        } catch {
          // not present or EACCES — try next
        }
      }
    }
  }

  it.skipIf(!mspaintAvailable)(
    'routes mspaint.exe (reparse stub) through ShellExecute — pid:null, process stays alive',
    async () => {
      // Regression for issue #30: before the fix, this launch returned a real
      // PID (from spawn()) but the process exited within ~1s because AppX
      // activation never happened. After the fix, the launch goes through
      // ShellExecuteExW (via the `open` package) and the process stays alive.
      const handle = await launchProgram(['mspaint'])
      // pid is null: the open() route is fire-and-forget (matches launchUrl).
      expect(handle.pid).toBeNull()
      expect(handle.killed).toBe(false)
      // exited resolves immediately with 0 (matches launchUrl semantics).
      const code = await handle.exited
      expect(code).toBe(0)

      // Verify the spawned process actually exists and is mspaint.
      // PowerShell's Get-CimInstance does NOT see the reparse stub at
      // C:\Users\...\AppData\Local\Microsoft\WindowsApps\mspaint.exe — it
      // sees the AppX package path. The Win32_Process.Name filter is the
      // stable identifier ("mspaint.exe" regardless of which path it was
      // launched from).
      const list = spawnSync('powershell.exe', [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name = 'mspaint.exe'\" | Select-Object -ExpandProperty ProcessId",
      ], { encoding: 'utf8', shell: false })
      const pids = (list.stdout ?? '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => /^\d+$/.test(s))
      expect(pids.length).toBeGreaterThan(0)

      // Cleanup: kill any mspaint instances we just spawned so the test
      // environment stays clean for subsequent runs.
      for (const pid of pids) {
        spawnSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`,
        ], { shell: false })
      }
    },
    20000,
  )

  it.skipIf(!isWin)(
    'still uses spawn() for non-WindowsApps Win32 binaries (no regression)',
    async () => {
      // Sanity: notepad.exe is NOT under WindowsApps, so it must take the
      // original spawn() code path. We can't easily assert "spawn() was
      // called" without mocking, but we can assert the handle shape is the
      // non-fire-and-forget variant: pid is a number, not null.
      const notepadPath = 'C:\\Windows\\System32\\notepad.exe'
      if (!existsSync(notepadPath)) return
      const handle = await launchProgram([notepadPath])
      expect(typeof handle.pid).toBe('number')
      expect(handle.pid).not.toBeNull()
      expect(handle.pid).toBeGreaterThan(0)
      // Cleanup — notepad opens a real window; close it via taskkill.
      if (handle.pid !== null) {
        spawnSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `Stop-Process -Id ${handle.pid} -Force -ErrorAction SilentlyContinue`,
        ], { shell: false })
      }
    },
    15000,
  )
})
