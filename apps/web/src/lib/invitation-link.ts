// Only forward the invitation fragment. The join route performs the actual inspection.
export function invitationPath(input: string, origin: string) {
  try {
    const url = new URL(input);
    if (
      url.origin !== origin ||
      url.pathname !== '/join' ||
      url.username ||
      url.password ||
      url.search
    )
      return null;
    return /^#(?:meeting=mi|token=gi)_[A-Za-z0-9_-]{43}$/.test(url.hash)
      ? '/join' + url.hash
      : null;
  } catch {
    return null;
  }
}
