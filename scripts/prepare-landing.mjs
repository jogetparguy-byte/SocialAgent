import {copyFile, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const source = fileURLToPath(new URL('../public/', import.meta.url))
const staging = await mkdtemp(join(tmpdir(), 'selasend-landing-'))
const output = join(staging, 'public')
await Promise.all([
  mkdir(join(staging, 'api')),
  mkdir(join(staging, 'lib')),
  mkdir(join(output, 'assets'), {recursive: true})
])

const deploymentFiles = [
  'api/enrollment.mjs', 'api/waitlist.mjs', 'lib/waitlist.mjs',
  'package.json', 'vercel.json'
]
await Promise.all(deploymentFiles.map(file => copyFile(
  new URL(`../landing/${file}`, import.meta.url), join(staging, file)
)))

const files = [
  'privacy.html', 'terms.html', 'legal.css',
  'landing.css', 'landing.js', 'loading.css', 'loading.js', 'questions.js',
  'assets/codex-color.svg', 'assets/dm.woff2', 'assets/logo.svg',
  'assets/sky.svg', 'assets/youtube.svg'
]
await Promise.all(files.map(file => copyFile(join(source, file), join(output, file))))

const landing = await readFile(join(source, 'landing.html'), 'utf8')
await writeFile(join(output, 'index.html'), landing.replace(
  'href="/index.html"', 'href="https://socialagent-irsyad1.vercel.app/index.html"'
))
console.log(staging)
