'use client';

import { TileLayer } from 'react-leaflet';
import type { MapStyle } from '../domain/layout';

const layers = {
  satellite: { attribution: 'Tiles &copy; Esri', maxNativeZoom: 19, url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' },
  google: { attribution: 'Google', maxNativeZoom: 22, url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}' },
  street: { attribution: '&copy; OpenStreetMap', maxNativeZoom: 19, url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png' },
};
export default function LayoutBaseTiles({ style = 'google', maxZoom = 24 }: { style?: MapStyle; maxZoom?: number }) {
  return <TileLayer key={style} {...(layers[style] ?? layers.google)} maxZoom={maxZoom} />;
}
