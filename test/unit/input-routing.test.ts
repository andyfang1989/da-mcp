import { describe, it, expect } from 'vitest'
import { runCli } from '../../src/input/routing.js'
import { readShellLocation } from '../../src/input/mouse.js'

const node = process.execPath

describe('runCli', () => {
  it('returns the exit status and what the tool printed', () => {
    expect(runCli(node, ['-e', 'process.stdout.write("X=1\\nY=2\\n")'])).toEqual({ status: 0, stdout: 'X=1\nY=2\n' })
  })

  it('reports a non-zero exit in the status', () => {
    expect(runCli(node, ['-e', 'process.exit(3)']).status).toBe(3)
  })

  it('throws NATIVE_MISSING when the tool is not installed', () => {
    expect(() => runCli('da-mcp-no-such-tool', [])).toThrow(expect.objectContaining({ code: 'NATIVE_MISSING' }))
  })
})

describe('readShellLocation', () => {
  it('parses the X/Y the tool prints', () => {
    expect(readShellLocation(node, ['-e', 'console.log("X=640\\nY=480\\nSCREEN=0")'])).toEqual({ x: 640, y: 480 })
  })

  it('fails with NATIVE_FAILED when the tool exits non-zero', () => {
    expect(() => readShellLocation(node, ['-e', 'process.exit(1)'])).toThrow(/exited with status 1/)
  })
})
