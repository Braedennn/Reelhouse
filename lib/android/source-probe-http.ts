import { registerPlugin } from '@capacitor/core';
import { requireHttpsUrl, type AndroidResponse } from './http';

interface NativeSourceProbePlugin {
  peek(options: {
    url: string;
    maxBytes: number;
    timeoutMs: number;
    headers: Record<string, string>;
  }): Promise<{
    status: number;
    headers: Record<string, string>;
    data: string;
    url: string;
  }>;
}

const plugin = registerPlugin<NativeSourceProbePlugin>('SourceProbe');

/** Reads at most maxBytes in Java and disconnects, even when Range is ignored. */
export async function androidSourcePeek(
  url: string,
  maxBytes: number,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<AndroidResponse> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > 256 * 1024) {
    throw new Error('Source probe size must be between 1 and 262144 bytes');
  }
  const response = await plugin.peek({
    url: requireHttpsUrl(url),
    maxBytes,
    timeoutMs: options.timeoutMs ?? 3_500,
    headers: options.headers ?? {},
  });
  const binary = atob(response.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return {
    status: response.status,
    headers: response.headers ?? {},
    body: '',
    bytes,
    url: response.url || url,
  };
}
