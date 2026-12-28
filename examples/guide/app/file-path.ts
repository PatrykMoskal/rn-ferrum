export function toPath(pathOrUrl: string): string {
  const scheme = "file://";
  if (!pathOrUrl.startsWith(scheme)) return pathOrUrl;
  // A URL contains a space as %20.
  return decodeURIComponent(pathOrUrl.slice(scheme.length));
}
