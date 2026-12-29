export const assetName = (platform: string, arch: string) => (platform === "win32" ? "SPLained-Setup.exe" : `SPLained-mac-${arch}.zip`);

export function newer(a: string, b: string) {
  const x = a.split("."), y = b.split(".");
  for (let i = 0; i < 3; i++) {
    const p = parseInt(x[i] ?? "0", 10) || 0, q = parseInt(y[i] ?? "0", 10) || 0;
    if (p !== q) return p > q;
  }
  return false;
}
