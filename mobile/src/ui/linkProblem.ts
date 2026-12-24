import type { BitcodeState } from '../core/types.ts';
import type { TextKey } from '../i18n/it.ts';

export type LinkProblem = { title: TextKey; body: TextKey; action: 'retry' | 'unlink' | null };

export function linkProblem({ phase, reason }: BitcodeState['link']): LinkProblem | null {
  if (phase !== 'offline' && phase !== 'blocked') return null;
  switch (reason) {
    case 'certificate_changed':
      return { title: 'link_certificate', body: 'link_certificate_body', action: 'unlink' };
    case 'app_too_old':
      return { title: 'link_updateApp', body: 'link_updateApp_body', action: null };
    case 'desktop_too_old':
      return { title: 'link_updateDesktop', body: 'link_updateDesktop_body', action: 'retry' };
    case 'unavailable':
      return { title: 'link_unavailable', body: 'link_unavailable_body', action: 'retry' };
    default:
      return { title: 'link_offline', body: 'link_offline_body', action: 'retry' };
  }
}
