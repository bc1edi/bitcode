import { validateServers } from '../../wallet/servers.ts';
import type { WalletErrorCode, WalletServers } from '../../wallet/types.ts';

export type ServerForm = { esploraUrl: string; rgbProxyUrl: string };
export type ServerProblems = Record<keyof ServerForm, WalletErrorCode | null>;

/** `validateServers` stops at the first problem; here each field is checked next to a value that is known to be good. */
export function serverProblems(form: ServerForm, good: WalletServers): ServerProblems {
  const check = (servers: ServerForm) => {
    const result = validateServers({ kind: 'own', ...servers });
    return result.ok ? null : result.code;
  };
  return {
    esploraUrl: check({ esploraUrl: form.esploraUrl, rgbProxyUrl: good.rgbProxyUrl }),
    rgbProxyUrl: check({ esploraUrl: good.esploraUrl, rgbProxyUrl: form.rgbProxyUrl }),
  };
}
