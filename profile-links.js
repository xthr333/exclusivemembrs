const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const privateSuffix = /(?:^|\.)(?:local|localhost|internal|test|invalid|example|lan|home\.arpa|onion)$/;

export const profileLinkError = 'Enter a public HTTPS URL without credentials or a custom port.';

export function normalizeProfileLink(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (input.length > 400 || !/^https:\/\/[^/]/i.test(input) || /[\s\x00-\x1f\x7f\\]/.test(input)) return null;
  let url;
  try { url = new URL(input); }
  catch { return null; }

  const hostname = url.hostname.replace(/\.$/, '');
  const labels = hostname.split('.');
  if (url.username || url.password || url.port || url.href.length > 400 || hostname.length > 253 ||
      labels.length < 2 || !labels.every(label => dnsLabel.test(label)) ||
      !/[a-z]/.test(labels.at(-1)) || privateSuffix.test(hostname)) return null;

  return url.href;
}
