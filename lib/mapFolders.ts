type MapFolderMetadata = { metadata?: { mapId?: string; mapName?: string; areaType?: string }; fileName?: string };

/** Stable folder identity and display name for saved map snapshots, including legacy maps. */
export function getMapFolderId(snapshot: MapFolderMetadata): string {
  return snapshot.metadata?.mapId ?? 'mapa-1';
}

export function getMapFolderName(snapshot: MapFolderMetadata): string {
  return snapshot.metadata?.mapName?.trim() || snapshot.metadata?.areaType || snapshot.fileName || 'Croqui sem nome';
}
