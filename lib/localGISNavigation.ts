export function addLocalGISTab(tabs: string[], id: string, maximum = Number.MAX_SAFE_INTEGER): string[] {
  const limit = Math.max(1, Math.floor(maximum));
  return [...tabs.filter((tab) => tab !== id), id].slice(-limit);
}

export function removeLocalGISTab(tabs: string[], id: string): string[] {
  return tabs.filter((tab) => tab !== id);
}
