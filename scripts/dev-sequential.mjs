import { spawn } from 'child_process'
import { pathToFileURL } from 'node:url'

const BACKEND_URL = process.env.VITE_BACKEND_URL || 'http://localhost:5001'
const HEALTH_URL = `${BACKEND_URL}/api/health`

export async function checkHealth(endpoint = HEALTH_URL, fetcher = fetch) {
  const primary = new URL(endpoint)
  const endpoints = [primary]
  if (primary.hostname === 'localhost') {
    const fallback = new URL(primary)
    fallback.hostname = '127.0.0.1'
    endpoints.push(fallback)
  }
  for (const url of endpoints) {
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(1500), redirect: 'error' })
      if (!response.ok) continue
      const health = await response.json()
      if ((response.status === 200 && health?.status === 'ok') ||
          (response.status === 206 && health?.dbHealth?.healthy === true)) return true
    } catch {
      // Try the IPv4 fallback when localhost resolves to an unreachable service.
    }
  }
  return false
}

let backendExited = false
let backendExitCode = null

async function waitForBackendReady() {
  const timeoutSeconds = Number(process.env.DEV_BACKEND_TIMEOUT_SEC || 120)
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) {
    throw new Error('DEV_BACKEND_TIMEOUT_SEC must be a positive number')
  }
  const startedAt = performance.now()
  const deadline = startedAt + timeoutSeconds * 1000
  console.log(`[dev:seq] ⏳ Step 1/3: Waiting for backend to initialize at ${HEALTH_URL} (max ${timeoutSeconds}s)...`)
  let attempts = 0
  while (performance.now() < deadline) {
    if (backendExited) {
      throw new Error(`trstprep-backend exited prematurely with code ${backendExitCode}. Aborting startup.`)
    }
    attempts++
    const ready = await checkHealth()
    if (ready) {
      console.log(`\n[dev:seq] ✅ Backend is up and healthy!\n`)
      return
    }
    if (attempts % 5 === 0) {
      process.stdout.write(`\n[dev:seq] Backend initializing... (${Math.round((performance.now() - startedAt) / 1000)}s)`)
    } else {
      process.stdout.write('.')
    }
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(1000, deadline - performance.now()))))
  }
  throw new Error(`Timed out after ${timeoutSeconds}s waiting for backend at ${HEALTH_URL}`)
}

const processes = []

function spawnProcess(name, shellCommand) {
  console.log(`[dev:seq] 🚀 Starting ${name}...`)
  // Command strings are our own constants (workspace filter names), never
  // user input, so spawning via shell without a separate args array avoids
  // Node's DEP0190 (args + shell:true) deprecation warning.
  const child = spawn(shellCommand, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: true,
  })
  processes.push(child)
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.log(`[dev:seq] ${name} exited with code ${code}`)
    }
    if (name === 'trstprep-backend') {
      backendExited = true
      backendExitCode = code
    }
  })
  return child
}

const pkgMgr = (process.env.npm_config_user_agent?.includes('pnpm') || process.env.npm_execpath?.includes('pnpm')) ? 'pnpm' : 'npm'

async function main() {
  // Step 1: Start backend
  spawnProcess('trstprep-backend', `${pkgMgr} --filter trstprep-backend run dev`)

  // Step 2: Wait for backend health check
  await waitForBackendReady()

  // Step 3: Start frontend
  console.log(`[dev:seq] ⏳ Step 2/3: Launching frontend...`)
  spawnProcess('trstprep-frontend', `${pkgMgr} --filter trstprep-frontend run dev`)
  
  // Wait 2 seconds before launching admin panel
  await new Promise((r) => setTimeout(r, 2000))

  // Step 4: Start admin panel
  console.log(`[dev:seq] ⏳ Step 3/3: Launching admin panel...`)
  spawnProcess('trstprep-admin', `${pkgMgr} --filter trstprep-admin run dev`)
}

function cleanup(exitCode = 0) {
  console.log('\n[dev:seq] Shutting down all processes...')
  processes.forEach((proc) => {
    if (proc && proc.pid) {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/F', '/T', '/PID', proc.pid.toString()], { stdio: 'ignore' })
        } else {
          proc.kill('SIGINT')
        }
      } catch {}
    }
  })
  setTimeout(() => process.exit(exitCode), 500)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.on('SIGINT', () => cleanup())
  process.on('SIGTERM', () => cleanup())

  main().catch((err) => {
    console.error('[dev:seq] Error:', err)
    cleanup(1)
  })
}
