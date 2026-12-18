export const DELIVERY_POINTS = [
  {
    id: "titik-0-dieng",
    name: "Sekitaran Titik 0 Dieng",
    mapsUrl: "https://maps.app.goo.gl/ebpfM1Zyn7f1rmZ49?g_st=aw",
    coordinates: { lat: -7.2042863, lng: 109.9112069 },
  },
  {
    id: "tugu-dieng",
    name: "0 Km Dieng Banjarnegara",
    mapsUrl: "https://maps.app.goo.gl/XZzyY47inaFc8ZTC6?g_st=aw",
    coordinates: { lat: -7.2032744, lng: 109.9034312 },
  },
  {
    id: "gapura-dieng-plateau",
    name: "Gapura Dieng Plateau",
    mapsUrl: "https://maps.app.goo.gl/YDJdtxzbytw3Uj628?g_st=aw",
    coordinates: { lat: -7.2159577, lng: 109.9299284 },
  },
  {
    id: "parkiran-tuk-bima-lukar",
    name: "Parkiran Tuk Bima Lukar",
    mapsUrl: "https://maps.app.goo.gl/jkEaGfodSWUmHnG89?g_st=aw",
    coordinates: { lat: -7.204561, lng: 109.9129018 },
  },
  {
    id: "parkiran-telaga-warna",
    name: "Parkiran Telaga Warna",
    mapsUrl: "https://maps.app.goo.gl/xYKej1XQnTBnb22P9?g_st=aw",
    coordinates: { lat: -7.2153478, lng: 109.9132896 },
  },
] as const;

export type DeliveryPointId = (typeof DELIVERY_POINTS)[number]["id"];

export function getDeliveryPoint(id: unknown) {
  return DELIVERY_POINTS.find((point) => point.id === id);
}

export function getDeliveryPointForAddress(address?: string) {
  const normalizedAddress = address?.trim();
  if (!normalizedAddress) return undefined;
  return DELIVERY_POINTS.find(
    (point) => normalizedAddress === point.name || normalizedAddress.startsWith(`${point.name} —`)
  );
}
