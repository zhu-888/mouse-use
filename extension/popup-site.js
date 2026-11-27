export function siteOrigin(url) {
  try {
    const site = new URL(url);
    if (site.protocol === 'http:' || site.protocol === 'https:') return site.origin;
  } catch {
    // Chrome withholds the URL until the user grants access to the site.
  }
  return null;
}

export function hostPattern(origin) {
  const {protocol, hostname} = new URL(origin);
  return protocol + '//' + hostname + '/*';
}

export const siteKey = origin => 'site:' + origin;

export async function allowed(origin) {
  const key = siteKey(origin);
  const [data, granted] = await Promise.all([
    chrome.storage.local.get(key),
    chrome.permissions.contains({origins: [hostPattern(origin)]}),
  ]);
  return data[key] === true && granted;
}
