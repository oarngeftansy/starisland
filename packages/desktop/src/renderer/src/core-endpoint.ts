import { CoreEndpoint, PROTOCOL_VERSION } from '@antumi/protocol'

// Inside Electron (or the LAN web bridge) `window.antumi.getCoreEndpoint()` resolves the endpoint;
// in a plain preview browser it can also come from ?ws= or ?port=&token=.
export async function resolveCoreEndpoint(): Promise<CoreEndpoint | null> {
  if (window.antumi) {
    const parsed = CoreEndpoint.nullable().safeParse(await window.antumi.getCoreEndpoint())
    return parsed.success ? parsed.data : null
  }
  const query = new URLSearchParams(window.location.search)
  const wsUrl = query.get('ws')
  if (wsUrl) {
    return { port: 0, token: 'lan', pid: 0, protocolVersion: PROTOCOL_VERSION, wsUrl }
  }
  const port = Number(query.get('port'))
  const token = query.get('token')
  return port && token ? { port, token, pid: 0, protocolVersion: PROTOCOL_VERSION } : null
}
