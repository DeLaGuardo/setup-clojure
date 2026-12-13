import * as core from '@actions/core'
import * as io from '@actions/io'
import * as tc from '@actions/tool-cache'
import * as exec from '@actions/exec'
import * as path from 'path'
import * as os from 'os'
import * as fs from './fs'
import * as utils from './utils'

export const identifier = 'Leiningen'

const LEIN_JAR_BASE_URL =
  'https://github.com/technomancy/leiningen/releases/download'

function is404Error(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'httpStatusCode' in error &&
    error.httpStatusCode === 404
  )
}

async function downloadStandaloneJar(
  version: string,
  githubAuth?: string
): Promise<string> {
  const jarFileName = `leiningen-${version}-standalone.jar`
  const jarPath = path.join(utils.getTempDir(), jarFileName)
  const jarUrl = `${LEIN_JAR_BASE_URL}/${version}/${jarFileName}`
  core.info(`Downloading Leiningen JAR from ${jarUrl}`)

  try {
    return await tc.downloadTool(jarUrl, jarPath, githubAuth)
  } catch (error) {
    if (!is404Error(error)) {
      throw error
    }

    const zipFileName = jarFileName.replace(/\.jar$/, '.zip')
    const zipUrl = `${LEIN_JAR_BASE_URL}/${version}/${zipFileName}`
    const zipPath = path.join(utils.getTempDir(), zipFileName)

    core.info(
      `Leiningen JAR returned 404, retrying ZIP artifact from ${zipUrl}`
    )

    const downloadedZipPath = await tc.downloadTool(zipUrl, zipPath, githubAuth)
    await io.mv(downloadedZipPath, jarPath)
    return jarPath
  }
}

const CODEBERG_SCRIPT_VERSION = '2.13.0'

function binScriptUrl(
  version: string,
  file: string,
  useCodeberg: boolean
): string {
  return useCodeberg
    ? `https://codeberg.org/api/v1/repos/leiningen/leiningen/raw/bin/${file}?ref=${version}`
    : `https://raw.githubusercontent.com/technomancy/leiningen/${version}/bin/${file}`
}

const LEIN_VERSION_PATTERN = /LEIN_VERSION\s*=\s*["']?([^"'\s]+)/

async function verifyBinScriptVersion(
  scriptPath: string,
  url: string,
  version: string
): Promise<void> {
  const content = await fs.readFile(scriptPath, 'utf8')
  const scriptVersion = LEIN_VERSION_PATTERN.exec(content)?.[1]

  if (scriptVersion === undefined) {
    core.debug(`No LEIN_VERSION found in ${url}, skipping version check`)
    return
  }

  if (scriptVersion !== version) {
    throw new Error(
      `Leiningen launcher script downloaded from ${url} is for version ${scriptVersion}, but version ${version} was requested`
    )
  }
}

async function downloadBinScript(
  version: string,
  file: string,
  useCodeberg: boolean,
  auth?: string
): Promise<string> {
  const url = binScriptUrl(version, file, useCodeberg)
  const scriptPath = await tc.downloadTool(
    url,
    path.join(utils.getTempDir(), file),
    auth
  )
  await verifyBinScriptVersion(scriptPath, url, version)
  return scriptPath
}

export async function setup(
  version: string,
  githubAuth?: string,
  codebergAuth?: string
): Promise<void> {
  let toolPath = tc.find(
    identifier,
    utils.getCacheVersionString(version),
    os.arch()
  )

  if (toolPath && version !== 'latest') {
    core.info(`Leiningen found in cache ${toolPath}`)
  } else {
    // Resolve 'latest' to actual version number
    const resolvedVersion =
      version === 'latest' ? await getLatestVersion(githubAuth) : version

    const useCodeberg = utils.versionGte(
      resolvedVersion,
      CODEBERG_SCRIPT_VERSION
    )
    const binAuth = useCodeberg ? codebergAuth : githubAuth

    const binScripts = []
    if (utils.isWindows()) {
      for (const ext of ['ps1', 'bat']) {
        binScripts.push(
          await downloadBinScript(
            resolvedVersion,
            `lein.${ext}`,
            useCodeberg,
            binAuth
          )
        )
      }
    } else {
      binScripts.push(
        await downloadBinScript(resolvedVersion, 'lein', useCodeberg, binAuth)
      )
    }

    const jarPath = await downloadStandaloneJar(resolvedVersion, githubAuth)

    const tempDir: string = path.join(
      utils.getTempDir(),
      `temp_${Math.floor(Math.random() * 2000000000)}`
    )
    const leiningenDir = await installLeiningen(
      binScripts,
      jarPath,
      resolvedVersion,
      tempDir
    )
    core.debug(`Leiningen installed to ${leiningenDir}`)
    toolPath = await tc.cacheDir(
      leiningenDir,
      identifier,
      utils.getCacheVersionString(version)
    )
  }

  const leiningenJarPath = await leiningenJar(toolPath)

  if (leiningenJarPath !== null) {
    core.exportVariable('LEIN_JAR', leiningenJarPath)
  }

  core.exportVariable('LEIN_HOME', toolPath)
  core.addPath(path.join(toolPath, 'bin'))
}

async function getLatestVersion(githubAuth?: string): Promise<string> {
  const response = await fetch(
    'https://api.github.com/repos/technomancy/leiningen/releases/latest',
    {
      headers: githubAuth ? {Authorization: githubAuth} : {}
    }
  )
  if (!response.ok) {
    throw new Error(
      `Failed to fetch latest Leiningen version: ${response.statusText}`
    )
  }
  const data = (await response.json()) as {tag_name: string}
  return data.tag_name
}

async function installLeiningen(
  binScripts: string[],
  jarPath: string,
  version: string,
  destinationFolder: string
): Promise<string> {
  await io.mkdirP(destinationFolder)

  const toolDir = path.join(destinationFolder, 'leiningen')

  for (const binScript of binScripts) {
    const bin = path.normalize(binScript)
    const binStats = await fs.stat(bin)
    if (binStats.isFile()) {
      const binDir = path.join(toolDir, 'bin')

      await io.mkdirP(binDir)

      await io.mv(bin, path.join(binDir, `${path.basename(bin)}`))

      if (!utils.isWindows()) {
        await fs.chmod(path.join(binDir, 'lein'), '0755')
      }
    } else {
      throw new Error('Not a file')
    }
  }

  const selfInstallsDir = path.join(toolDir, 'self-installs')
  await io.mkdirP(selfInstallsDir)
  const jarFileName = `leiningen-${version}-standalone.jar`
  await io.mv(jarPath, path.join(selfInstallsDir, jarFileName))

  const version_cmd = utils.isWindows()
    ? 'powershell .\\lein.ps1 version'
    : './lein version'

  const env: {[key: string]: string} = {
    LEIN_HOME: toolDir
  }

  if (process.env['PATH']) {
    env['PATH'] = process.env['PATH']
  }
  if (process.env['JAVA_CMD']) {
    env['JAVA_CMD'] = process.env['JAVA_CMD']
  }

  await exec.exec(version_cmd, [], {
    cwd: path.join(toolDir, 'bin'),
    env
  })

  return toolDir
}

async function leiningenJar(toolPath: string): Promise<string | null> {
  const files = await fs.readdir(path.join(toolPath, 'self-installs'))
  if (files) {
    for (const file of files) {
      if (file.endsWith('.jar')) {
        return path.join(toolPath, 'self-installs', file)
      }
    }
  }

  return null
}
