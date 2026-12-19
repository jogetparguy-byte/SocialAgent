const appOrigin = 'https://socialagent-irsyad1.vercel.app'
const maxBodyBytes = 4096

export function waitlistEndpoint(method, path) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== method) {
      res.setHeader('Allow', method)
      return res.status(405).json({error: 'Method not allowed'})
    }

    const headers = {
      'x-vercel-protection-bypass': process.env.WAITLIST_UPSTREAM_SECRET
    }
    if (!headers['x-vercel-protection-bypass']) {
      return res.status(503).json({error: 'Waitlist temporarily unavailable'})
    }

    let body
    if (method === 'POST') {
      if (req.headers.origin !== `https://${req.headers.host}`) {
        return res.status(403).json({error: 'Invalid origin'})
      }
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return res.status(415).json({error: 'Expected JSON'})
      }
      body = JSON.stringify(req.body)
      if (!body || Buffer.byteLength(body) > maxBodyBytes) {
        return res.status(400).json({error: 'Invalid application'})
      }
      headers['Content-Type'] = 'application/json'
      headers.Origin = appOrigin
    }

    try {
      const response = await fetch(appOrigin + path, {
        method,
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(8000)
      })
      if (response.ok) {
        if (method === 'POST') return res.status(200).json({})
        const {enabled, open} = await response.json()
        return res.status(200).json({enabled: enabled === true, open: open === true})
      }
      if (method === 'POST' && [400, 409, 429].includes(response.status)) {
        const {error} = await response.json()
        return res.status(response.status).json({error})
      }
    } catch {
      // Return the same response for timeouts, network errors and auth redirects.
    }
    return res.status(503).json({error: 'Waitlist temporarily unavailable'})
  }
}
