import {ports} from './chat.js'

export async function findConnector() {
  return Promise.any(ports.map(async port => {
    const url = 'http://127.0.0.1:' + port
    const response = await fetch(url + '/status', {
      signal:AbortSignal.timeout(2500), cache:'no-store', redirect:'error'
    })
    const status = await response.json()
    if (!status.desktop || !status.session) throw Error()
    return {...status, url}
  }))
}

export async function connect(connector, accountIds, api) {
  const {token} = await api('key', {name:'Codex CLI', scopes:['read','draft'], accountIds})
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  const keyId = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('')
  try {
    const response = await fetch(connector.url + '/pair', {
      method:'POST', body:token, redirect:'error', signal:AbortSignal.timeout(40000),
      headers:{'X-SocialAgent':connector.session}
    })
    const result = await response.json()
    if (!response.ok || result.keyId !== keyId) throw Error(result.error || 'Connection failed. Try again.')
    return keyId
  } catch (error) {
    try {
      await api('revoke', {keyId})
    } catch {
      throw Error('Connection failed. Revoke the new Codex CLI key in AI agents.')
    }
    throw error
  }
}

export async function installer() {
  const response = await fetch('/codex-connector.js', {redirect:'error', cache:'no-store'})
  if (!response.ok || !response.headers.get('content-type')?.includes('javascript')) throw Error('Download failed. Try again.')
  const source = await response.text()
  const script = `#!/bin/bash
set -eu
umask 077
export PATH="$HOME/.local/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  set +e
  set +u
  . "$HOME/.nvm/nvm.sh"
  set -eu
fi
node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 24 ? 1 : 0)' || { echo 'Install Node.js 24 or later first.'; exit 1; }
command -v codex >/dev/null || { echo 'Install Codex CLI first.'; exit 1; }
codex login status || codex login
${location.hostname === 'socialagent-irsyad1.vercel.app' ? 'command -v vercel >/dev/null || { echo "Install Vercel CLI first."; exit 1; }\nvercel whoami || vercel login' : ''}
tools="$(dirname "$(command -v node)"):$(dirname "$(command -v codex)")"
if command -v vercel >/dev/null; then tools="$tools:$(dirname "$(command -v vercel)")"; fi
dir="$HOME/.local/share/socialagent"
units="$HOME/.config/systemd/user"
mkdir -p "$dir" "$units"
chmod 700 "$dir"
cat > "$dir/connector.mjs.new" <<'SOCIALAGENT_NODE'
${source}
SOCIALAGENT_NODE
mv "$dir/connector.mjs.new" "$dir/connector.mjs"
cat > "$units/socialagent.service" <<UNIT
[Unit]
Description=SocialAgent Codex connector
[Service]
WorkingDirectory=%h/.local/share/socialagent
Environment="PATH=$tools:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
Environment=SOCIALAGENT_ORIGIN=${location.origin}
ExecStart="$(command -v node)" "%h/.local/share/socialagent/connector.mjs" --desktop
Restart=on-failure
UMask=0077
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable socialagent.service
systemctl --user restart socialagent.service
echo 'Return to SocialAgent to approve access.'
`
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([script], {type:'application/octet-stream'}))
  link.download = 'SocialAgent-Linux.sh'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
