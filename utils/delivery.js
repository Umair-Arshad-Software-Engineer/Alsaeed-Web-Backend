// utils/delivery.js
// Delivery rules. Keep these in step with src/constants/delivery.js in the
// website project.

const DELIVERY = {
  localFee: 150, // Rs, rider delivery
  localRadiusKm: 4,
  // Small allowance for GPS drift before an order is refused for rider delivery
  radiusToleranceKm: 0.3,
  courier: 'TCS',
};

// Branch map positions (latitude, longitude). Set a branch's lat/lng to null
// to leave it out of the distance check.
const BRANCHES = [
  { id: 'gaib-choke', name: 'Gaib Choke Branch', lat: 32.150613, lng: 74.187578 },
  { id: 'satellite-town', name: 'Satellite Town Branch', lat: 32.167338, lng: 74.204047 },
  // TODO: replace with the exact pin (Google Maps → right-click the shop → copy the numbers)
  { id: 'wapda-town', name: 'Wapda Town Branch', lat: null, lng: null },
];

const DELIVERY_TYPES = ['rider', 'tcs', 'pickup'];

function distanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Nearest branch that has a map position, or null
function nearestBranch(lat, lng) {
  let best = null;
  for (const b of BRANCHES) {
    if (b.lat == null || b.lng == null) continue;
    const d = distanceKm(lat, lng, b.lat, b.lng);
    if (!best || d < best.distanceKm) best = { ...b, distanceKm: d };
  }
  return best;
}

module.exports = { DELIVERY, BRANCHES, DELIVERY_TYPES, distanceKm, nearestBranch };
