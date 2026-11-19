import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export interface Config {
  apiUrl: string;
  apiToken: string | null;
  credentialsPath: string;
}

export function getCredentialStorePath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = env.HOME || homedir(),
): string {
  const explicitFile = env.TASKHUB_CREDENTIALS_FILE?.trim();
  if (explicitFile) {
    if (!isAbsolute(explicitFile)) {
      throw new Error('TASKHUB_CREDENTIALS_FILE must be an absolute path.');
    }
    return explicitFile;
  }

  const configHome = env.TASKHUB_CONFIG_DIR?.trim() || (
    platform === 'win32'
      ? join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'TaskHub')
      : platform === 'darwin'
        ? join(home, 'Library', 'Application Support', 'TaskHub')
        : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'taskhub')
  );

  if (!isAbsolute(configHome)) throw new Error('TASKHUB_CONFIG_DIR must be an absolute path.');
  return join(configHome, 'credentials.json');
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Validates the API URL transport policy: HTTPS anywhere, plain HTTP only for
 * an exact loopback hostname, and no embedded credentials. Error messages never
 * include the rejected URL, because it may contain userinfo.
 */
export function assertSafeApiUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('TASKHUB_API_URL must be a valid URL.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('TASKHUB_API_URL must use the HTTPS protocol (HTTP is only allowed for localhost).');
  }
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error('TASKHUB_API_URL must use HTTPS for remote servers. Only localhost, 127.0.0.1 and [::1] are allowed over HTTP.');
  }
  if (url.username || url.password) {
    throw new Error('TASKHUB_API_URL must not contain embedded credentials.');
  }
  return url;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiUrl = env.TASKHUB_API_URL || 'http://localhost:3001/api';
  assertSafeApiUrl(apiUrl);

  return {
    apiUrl,
    apiToken: env.TASKHUB_API_TOKEN || null,
    credentialsPath: getCredentialStorePath(env),
  };
}
