// Reads a ship's position from VesselAPI's answer to /vessel/{imo}/position.
// AIS gives the destination as a UN/LOCODE; these are the ones on the route in data/voyage.json.
const PORTS = { GIGIB: 'Gibraltar', EGPSD: 'Port Said' };

const minutes = (time) => new Date(time).toISOString().slice(0, 16) + 'Z';
const within = (value, max) => (typeof value === 'number' && value >= 0 && value <= max ? value : null);

/** Speed and course are null when the ship did not send both. */
export function parseVesselApi(data, imo) {
  const p = data?.vesselPosition;
  if (!p || String(p.imo) !== imo || data.positionCheck?.identity_match === false) throw new Error(`VesselAPI did not return IMO ${imo}`);
  if (p.suspected_glitch) throw new Error('VesselAPI marks this position as a likely GPS error');
  if (typeof p.latitude !== 'number' || typeof p.longitude !== 'number' || Number.isNaN(Date.parse(p.timestamp))) throw new Error('VesselAPI has no position');
  const [speed, course] = [within(p.sog, 30), within(p.cog, 359.9)]; // AIS uses 102.3 and 360 for "not available"
  const known = speed !== null && course !== null;
  // The crew types the destination, often as "from > to".
  const e = data.vesselEta;
  const typed = e?.destination?.split('>').pop().trim();
  const code = e?.destination_port || typed?.replaceAll(' ', '');
  const eta = Date.parse(e?.eta);
  return {
    lat: +p.latitude.toFixed(5), lon: +p.longitude.toFixed(5), time: minutes(p.timestamp),
    speed: known ? speed : null, course: known ? course : null,
    port: PORTS[code] ?? (typed || code || null),
    eta: eta > Date.parse(p.timestamp) ? minutes(eta) : null, // AIS arrival times are in UTC
  };
}
