import { rows } from './dbRepository.js'

function words(value) {
  return (value || '')
    .toLowerCase()
    .replace(/[^а-яa-z0-9\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
}
// Как в листинге приложения 3, каждый вклад округляется до сложения.
export function runMatchingEngine(incident, requests) {
  const tokens = words(incident.extra_attributes.description)
  const route = incident.route_number?.trim().toUpperCase()
  return requests
    .flatMap((req) => {
      const days = Math.abs(new Date(incident.created_at) - new Date(req.created_at)) / 86400000
      if (req.status !== 'OPEN' || req.parent_sc_id !== incident.parent_sc_id || !(days <= 7)) return []
      const sRoute = route && route === req.route_number?.trim().toUpperCase() ? 45 : 0
      const sPvz = incident.pvz_hint === req.node_code ? 25 : 13
      const sTime = days <= 1 ? 15 : days <= 3 ? 8 : 3
      const terms = words(req.description)
      const hits = tokens.filter((w) =>
        terms.some((r) => r.startsWith(w.slice(0, 4)) || w.startsWith(r.slice(0, 4))),
      ).length
      const sText = hits ? Math.round(15 * Math.min(1, hits / Math.min(4, tokens.length))) : 0
      return [{ ...req, sRoute, sPvz, sTime, sText, total: sRoute + sPvz + sTime + sText }]
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 10)
}
export async function candidates(inc, db) {
  const requests = await rows(
    `SELECT r.request_id,r.status,r.created_at,r.description,r.expected_sku,r.route_number,n.node_code,n.parent_sc_id
 FROM lost_requests r JOIN logistics_nodes n ON n.node_id=r.pvz_node_id
 WHERE n.parent_sc_id=$1 AND r.status='OPEN' AND r.created_at BETWEEN $2::timestamptz-interval '168 hours' AND $2::timestamptz+interval '168 hours'
 ORDER BY request_id`,
    [inc.parent_sc_id, inc.created_at],
    db,
  )
  const top = runMatchingEngine(inc, requests)
  const media = await rows(
    "SELECT request_id,media_id FROM media_files WHERE request_id=ANY($1) AND uploaded_at>=now()-interval '1 year' ORDER BY media_id",
    [top.map((r) => r.request_id)],
    db,
  )
  return top.map((r) => ({
    ...r,
    photos: media.filter((m) => m.request_id === r.request_id).map((m) => m.media_id),
  }))
}
