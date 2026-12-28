import type { NotificationTexts } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

const TEXTS: Record<'it' | 'en', NotificationTexts> = {
  it: {
    channelStatus: 'Collegamento',
    channelUpdates: 'Aggiornamenti',
    connected: 'Collegato al computer',
    reconnecting: 'Riconnessione al computer',
    answerReady: 'Risposta pronta',
    confirmationNeeded: 'Serve la tua conferma sul computer',
    proposalOpen: 'C\'è una proposta di pagamento da controllare',
  },
  en: {
    channelStatus: 'Connection',
    channelUpdates: 'Updates',
    connected: 'Connected to the computer',
    reconnecting: 'Reconnecting to the computer',
    answerReady: 'Answer ready',
    confirmationNeeded: 'Your confirmation is needed on the computer',
    proposalOpen: 'There is a payment proposal to check',
  },
};

export function notificationTexts(language: 'system' | 'it' | 'en', systemLanguage: string | null): NotificationTexts {
  const chosen = language === 'system' ? systemLanguage : language;
  return TEXTS[chosen === 'it' ? 'it' : 'en'];
}
