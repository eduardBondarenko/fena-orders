export function getFrontendOrigin(configured: string | undefined): string {
  const value = configured?.trim();
  if (!value) {
    throw new Error('FRONTEND_URL must be configured');
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('FRONTEND_URL must be a valid HTTP(S) origin');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('FRONTEND_URL must be a valid HTTP(S) origin');
  }

  return url.origin;
}
