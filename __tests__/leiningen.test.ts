import * as _core from '@actions/core'
import * as _exec from '@actions/exec'
import * as _io from '@actions/io'
import * as _fs from '../src/fs'
import * as _tc from '@actions/tool-cache'
import * as _os from 'os'
import {join} from 'path'
import {VERSION} from '../src/version'

const toolPath = join(__dirname, 'runner', 'tools', 'leiningen')
const tempPath = join(__dirname, 'runner', 'temp', 'leiningen')
const downloadPath = join(__dirname, 'runner', 'download')
const jarDownloadPath = join(__dirname, 'runner', 'download', 'leiningen.jar')
const zipDownloadPath = join(__dirname, 'runner', 'download', 'leiningen.zip')
const cachePath = join(__dirname, 'runner', 'cache')

import * as leiningen from '../src/leiningen'

function httpError(statusCode: number): Error & {httpStatusCode: number} {
  return Object.assign(new Error(`Unexpected HTTP response: ${statusCode}`), {
    httpStatusCode: statusCode
  })
}

jest.mock('@actions/core')
const core: jest.Mocked<typeof _core> = _core as never

jest.mock('@actions/exec')
const exec: jest.Mocked<typeof _exec> = _exec as never

jest.mock('@actions/io')
const io: jest.Mocked<typeof _io> = _io as never

jest.mock('@actions/tool-cache')
const tc: jest.Mocked<typeof _tc> = _tc as never

jest.mock('os')
const os: jest.Mocked<typeof _os> = _os as never

jest.mock('../src/fs')
const fs: jest.Mocked<typeof _fs> = _fs as never

describe('leiningen tests', () => {
  beforeEach(async () => {
    process.env['RUNNER_TOOL_CACHE'] = toolPath
    process.env['RUNNER_TEMP'] = tempPath
    os.arch.mockReturnValue('x64')
    os.platform.mockReturnValue('linux')
    jest.spyOn(global.Math, 'random').mockReturnValue(1)
  })

  afterEach(async () => {
    jest.spyOn(global.Math, 'random').mockRestore()
    jest.resetAllMocks()
    global.fetch = undefined as never
    delete process.env['RUNNER_TOOL_CACHE']
    delete process.env['RUNNER_TEMP']
  })

  it('Throws if invalid version', async () => {
    const msg = 'Unexpected HTTP response: 403'
    tc.downloadTool.mockRejectedValueOnce(new Error(msg))
    await expect(leiningen.setup('1000')).rejects.toThrow(msg)
  })

  it('Install leiningen with normal version', async () => {
    // First call downloads lein script, second downloads the JAR
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockResolvedValueOnce(jarDownloadPath)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('2.9.1')

    // Versions before 2.13.0 fetch the lein script from GitHub raw
    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      1,
      'https://raw.githubusercontent.com/technomancy/leiningen/2.9.1/bin/lein',
      join(tempPath, 'lein'),
      undefined
    )

    // Verify JAR was downloaded from GitHub releases
    expect(tc.downloadTool).toHaveBeenCalledWith(
      'https://github.com/technomancy/leiningen/releases/download/2.9.1/leiningen-2.9.1-standalone.jar',
      expect.any(String),
      undefined
    )

    expect(io.mkdirP).toHaveBeenNthCalledWith(
      1,
      join(tempPath, 'temp_2000000000')
    )
    expect(io.mkdirP).toHaveBeenNthCalledWith(
      2,
      join(tempPath, 'temp_2000000000', 'leiningen', 'bin')
    )
    // Verify self-installs directory was created
    expect(io.mkdirP).toHaveBeenNthCalledWith(
      3,
      join(tempPath, 'temp_2000000000', 'leiningen', 'self-installs')
    )
    // Verify JAR was moved to self-installs
    expect(io.mv).toHaveBeenCalledWith(
      jarDownloadPath,
      join(
        tempPath,
        'temp_2000000000',
        'leiningen',
        'self-installs',
        'leiningen-2.9.1-standalone.jar'
      )
    )
    expect(exec.exec.mock.calls[0]).toMatchObject([
      './lein version',
      [],
      {
        cwd: join(tempPath, 'temp_2000000000', 'leiningen', 'bin'),
        env: {
          LEIN_HOME: join(tempPath, 'temp_2000000000', 'leiningen')
        }
      }
    ])
    expect(tc.cacheDir).toHaveBeenCalledWith(
      join(tempPath, 'temp_2000000000', 'leiningen'),
      'Leiningen',
      `2.9.1-${VERSION}`
    )
    expect(core.exportVariable).toHaveBeenCalledWith(
      'LEIN_HOME',
      join(cachePath)
    )
    expect(core.addPath).toHaveBeenCalledWith(join(cachePath, 'bin'))
  })

  it('Install latest leiningen', async () => {
    // Mock fetch for getting latest version
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({tag_name: '2.12.0'})
    })

    // First call downloads lein script, second downloads the JAR
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockResolvedValueOnce(jarDownloadPath)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('latest')

    // Verify latest version was fetched
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/technomancy/leiningen/releases/latest',
      expect.any(Object)
    )

    // Verify JAR was downloaded with resolved version
    expect(tc.downloadTool).toHaveBeenCalledWith(
      'https://github.com/technomancy/leiningen/releases/download/2.12.0/leiningen-2.12.0-standalone.jar',
      expect.any(String),
      undefined
    )

    expect(io.mkdirP).toHaveBeenNthCalledWith(
      1,
      join(tempPath, 'temp_2000000000')
    )
    expect(io.mkdirP).toHaveBeenNthCalledWith(
      2,
      join(tempPath, 'temp_2000000000', 'leiningen', 'bin')
    )
    expect(exec.exec.mock.calls[0]).toMatchObject([
      './lein version',
      [],
      {
        cwd: join(tempPath, 'temp_2000000000', 'leiningen', 'bin'),
        env: {
          LEIN_HOME: join(tempPath, 'temp_2000000000', 'leiningen')
        }
      }
    ])
    expect(tc.cacheDir).toHaveBeenCalledWith(
      join(tempPath, 'temp_2000000000', 'leiningen'),
      'Leiningen',
      `latest.0.0-${VERSION}`
    )
    expect(core.exportVariable).toHaveBeenCalledWith(
      'LEIN_HOME',
      join(cachePath)
    )
    expect(core.addPath).toHaveBeenCalledWith(join(cachePath, 'bin'))
  })

  it('Falls back to zip artifact when jar returns 404', async () => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockRejectedValueOnce(httpError(404))
    tc.downloadTool.mockResolvedValueOnce(zipDownloadPath)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('2.9.1')

    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      2,
      'https://github.com/technomancy/leiningen/releases/download/2.9.1/leiningen-2.9.1-standalone.jar',
      join(tempPath, 'leiningen-2.9.1-standalone.jar'),
      undefined
    )
    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      3,
      'https://github.com/technomancy/leiningen/releases/download/2.9.1/leiningen-2.9.1-standalone.zip',
      join(tempPath, 'leiningen-2.9.1-standalone.zip'),
      undefined
    )
    expect(io.mv).toHaveBeenCalledWith(
      zipDownloadPath,
      join(tempPath, 'leiningen-2.9.1-standalone.jar')
    )
    expect(io.mv).toHaveBeenCalledWith(
      join(tempPath, 'leiningen-2.9.1-standalone.jar'),
      join(
        tempPath,
        'temp_2000000000',
        'leiningen',
        'self-installs',
        'leiningen-2.9.1-standalone.jar'
      )
    )
  })

  it('Fails when both jar and zip artifacts return 404', async () => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockRejectedValueOnce(httpError(404))
    tc.downloadTool.mockRejectedValueOnce(httpError(404))

    await expect(leiningen.setup('2.9.1')).rejects.toThrow(
      'Unexpected HTTP response: 404'
    )

    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      2,
      'https://github.com/technomancy/leiningen/releases/download/2.9.1/leiningen-2.9.1-standalone.jar',
      join(tempPath, 'leiningen-2.9.1-standalone.jar'),
      undefined
    )
    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      3,
      'https://github.com/technomancy/leiningen/releases/download/2.9.1/leiningen-2.9.1-standalone.zip',
      join(tempPath, 'leiningen-2.9.1-standalone.zip'),
      undefined
    )
  })

  it('Fetches lein 2.13.0 script from the Codeberg API', async () => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockResolvedValueOnce(jarDownloadPath)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('2.13.0', 'Bearer gh', 'token cb')

    // 2.13.0+ fetch the lein script from the Codeberg API with the codeberg auth
    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      1,
      'https://codeberg.org/api/v1/repos/leiningen/leiningen/raw/bin/lein?ref=2.13.0',
      join(tempPath, 'lein'),
      'token cb'
    )

    // JAR still comes from GitHub releases, using the github auth
    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      2,
      'https://github.com/technomancy/leiningen/releases/download/2.13.0/leiningen-2.13.0-standalone.jar',
      join(tempPath, 'leiningen-2.13.0-standalone.jar'),
      'Bearer gh'
    )
  })

  it('Uses Codeberg for latest when it resolves to 2.13.0+', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({tag_name: '2.13.0'})
    })
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockResolvedValueOnce(jarDownloadPath)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('latest', 'Bearer gh', 'token cb')

    expect(tc.downloadTool).toHaveBeenNthCalledWith(
      1,
      'https://codeberg.org/api/v1/repos/leiningen/leiningen/raw/bin/lein?ref=2.13.0',
      join(tempPath, 'lein'),
      'token cb'
    )
  })

  it('Accepts a launcher script declaring the requested version', async () => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockResolvedValueOnce(jarDownloadPath)
    fs.readFile.mockResolvedValueOnce('export LEIN_VERSION="2.13.0"\n' as never)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('2.13.0')

    expect(fs.readFile).toHaveBeenCalledWith(downloadPath, 'utf8')
    expect(tc.cacheDir).toHaveBeenCalledWith(
      join(tempPath, 'temp_2000000000', 'leiningen'),
      'Leiningen',
      `2.13.0-${VERSION}`
    )
  })

  it('Fails when the launcher script is for another version', async () => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    fs.readFile.mockResolvedValueOnce(
      'export LEIN_VERSION="2.12.1-SNAPSHOT"\n' as never
    )

    await expect(leiningen.setup('2.13.0')).rejects.toThrow(
      'Leiningen launcher script downloaded from https://codeberg.org/api/v1/repos/leiningen/leiningen/raw/bin/lein?ref=2.13.0 is for version 2.12.1-SNAPSHOT, but version 2.13.0 was requested'
    )

    // Fails before the JAR is downloaded or anything is cached
    expect(tc.downloadTool).toHaveBeenCalledTimes(1)
    expect(exec.exec).not.toHaveBeenCalled()
    expect(tc.cacheDir).not.toHaveBeenCalled()
  })

  it.each([
    'export LEIN_VERSION="2.9.1"',
    'set LEIN_VERSION=2.9.1',
    "    $env:LEIN_VERSION = '2.9.1'"
  ])('Reads the script version from: %s', async line => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    fs.readFile.mockResolvedValueOnce(`rem header\r\n${line}\r\n` as never)

    await expect(leiningen.setup('2.9.2')).rejects.toThrow(
      'is for version 2.9.1, but version 2.9.2 was requested'
    )
  })

  it('Skips the version check when the script declares no version', async () => {
    tc.downloadTool.mockResolvedValueOnce(downloadPath)
    tc.downloadTool.mockResolvedValueOnce(jarDownloadPath)
    fs.readFile.mockResolvedValueOnce('#!/bin/sh\necho "lein"\n' as never)
    fs.stat.mockResolvedValueOnce({isFile: () => true} as never)
    tc.cacheDir.mockResolvedValueOnce(cachePath)

    await leiningen.setup('2.9.1')

    expect(tc.downloadTool).toHaveBeenCalledTimes(2)
    expect(tc.cacheDir).toHaveBeenCalled()
  })

  it('Uses version of leiningen installed in cache', async () => {
    tc.find.mockReturnValue(cachePath)
    await leiningen.setup('2.9.1')
    expect(core.exportVariable).toHaveBeenCalledWith(
      'LEIN_HOME',
      join(cachePath)
    )
    expect(core.addPath).toHaveBeenCalledWith(join(cachePath, 'bin'))
  })
})
