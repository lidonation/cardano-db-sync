import {PROFILES} from '../../../config/profiles';
import type {CardanoNetwork, BuildProfile} from '../../../config/profiles';

export type PilotNetwork = CardanoNetwork;

export function profileForNetwork(network: PilotNetwork): BuildProfile {
  return network === 'preview' ? PROFILES.dev : PROFILES.prod;
}

export function canonicalFreeTextSchemaUri(network: PilotNetwork): string {
  const profile = profileForNetwork(network);
  return `${profile.url}${profile.baseUrl}survey/free-text-v1.json`;
}

export interface ProfileUrlOptions {
  readonly label: string;
  /** Optional path prefixes relative to the profile base URL. */
  readonly pathPrefixes?: readonly string[];
  /** Require a path below the base URL, not the base directory itself. */
  readonly requireFile?: boolean;
}

/** Anchored pilot URLs must stay on the profile's own reviewed site origin and base path. */
export function requireProfileUrl(
  value: unknown,
  network: PilotNetwork,
  options: ProfileUrlOptions,
): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048)
    throw new Error(`${options.label} must be a bounded URL string`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${options.label} must be a valid URL`);
  }
  const profile = profileForNetwork(network);
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    // Also catches a bare trailing ? or #, which URL.search and URL.hash report as empty.
    /[?#]/.test(value) ||
    url.href !== value
  )
    throw new Error(`${options.label} must be a clean, normalized HTTPS URL`);
  if (url.origin !== profile.url || !url.pathname.startsWith(profile.baseUrl))
    throw new Error(`${options.label} must stay on the ${network} site origin and base path`);
  if (options.requireFile && (url.pathname === profile.baseUrl || url.pathname.endsWith('/')))
    throw new Error(`${options.label} must name a file below the site base path`);
  if (options.pathPrefixes) {
    const roots = options.pathPrefixes.map(
      (prefix) => profile.baseUrl + prefix.replace(/\/+$/, ''),
    );
    if (!roots.some((root) => url.pathname === root || url.pathname.startsWith(root + '/')))
      throw new Error(`${options.label} must stay on the reviewed survey route`);
  }
  return url.href;
}
