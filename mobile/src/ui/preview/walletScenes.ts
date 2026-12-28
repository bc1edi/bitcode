import type { AssetBalance, AssetInfo, Movement, SendReview, WalletStatus } from '../../wallet/types.ts';
import type { ProposalView } from '../../wallet/share/proposals.ts';
import type { RemoteCopy } from '../../wallet/share/copies.ts';
import type { RestoredCheck, WalletShareState } from '../../wallet/share/share.ts';
import { FIRST_TOKEN, PUBLIC_SERVERS } from '../../wallet/setup.ts';
import { BITCOIN } from '../wallet/bitcoin.ts';
import { chat, NOW } from './data';

const MINUTE = 60_000;
const ADDRESS = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const INVOICE = 'rgb:~/~/~/tb:wvout:Bf518D9k-YfBHUKE-ZWSDJdG-qaKyUbK-ZoexsaE-tAhue89-KloWFxQ';
const TXID = 'a'.repeat(64);
const usdt: AssetInfo = { ...FIRST_TOKEN, issued: '1000000000000', createdAt: NOW - 9e9 };
const lookalike: AssetInfo = { id: 'rgb:cSK9hbSI-_RG_rV4-GdsOfvq-aDquUGm-ASVMH90-It~k75g', ticker: 'USDT', name: 'Tether USD', precision: 6, source: 'unknown', issued: '50000000000', createdAt: NOW - 1e9 };
const balance = (asset: AssetInfo, spendable: string, reserved = '0'): AssetBalance => ({ asset, spendable, incoming: '0', reserved });

export const status: WalletStatus = {
  phase: 'ready', network: 'mutinynet', servers: PUBLIC_SERVERS, refreshedAt: NOW, backup: { madeAt: null, outdated: true }, assetsMissing: false, walletId: 'preview', contents: 'now',
};
export const balances = [balance(BITCOIN, '1840000', '10000'), balance(usdt, '61100000'), balance(lookalike, '99000000')];
export const movements: Movement[] = [
  { id: 'm1', kind: 'payment', asset: usdt, direction: 'in', amount: '25000000', feeSats: null, state: 'confirmed', txid: 'b'.repeat(64), at: NOW - 20 * MINUTE },
  { id: 'm2', kind: 'payment', asset: BITCOIN, direction: 'in', amount: '1850000', feeSats: null, state: 'confirmed', txid: 'c'.repeat(64), at: NOW - 3000 * MINUTE },
];

const reviewOf = (asset: AssetInfo, amount: string, destination: string): SendReview => ({
  id: 'r1', asset, destination, amount, feeSats: '320', carrierSats: asset.id === 'btc' ? '0' : '1000', changeSats: '8680', expiresAt: NOW + 60 * MINUTE, txid: TXID,
});
const proposal: ProposalView = {
  proposalId: '3f0c2a52-6f0e-4f0a-9d57-1c6e0f6b2a11', chatId: chat.chatId, chatName: chat.name, assetId: 'btc', amount: '250000', destination: ADDRESS,
  reason: 'Quota di dicembre per il dominio, come mi hai chiesto stamattina.', asset: BITCOIN, isNewRecipient: true, repeatsPayment: false, expiresAt: NOW + 8.5 * MINUTE,
  step: 'review', review: reviewOf(BITCOIN, '250000', ADDRESS), failure: null, outcome: null, reported: false,
};
const token = (asset: AssetInfo): Partial<ProposalView> => ({ asset, assetId: asset.id, amount: '40000000', destination: INVOICE, review: reviewOf(asset, '40000000', INVOICE) });
const closed = (change: Partial<ProposalView>): ProposalView => ({ ...proposal, step: 'closed', review: null, reported: true, ...change });

const off: WalletShareState = {
  ready: true, computer: 'ready', canPropose: true, sharing: { on: false, computerHasOldData: false, sentAt: null, failure: null },
  copies: { on: false, sending: false, stored: null, problem: null }, proposals: { on: false }, proposal: null, restored: null, unsaved: false,
};
const stored = { copyId: 'c_1', walletId: 'preview', contents: 'now', madeAt: NOW - 30 * MINUTE, receivedAt: NOW - 30 * MINUTE, bytes: 48_000, outdated: false };
const on: WalletShareState = { ...off, sharing: { ...off.sharing, on: true, sentAt: NOW - 3 * MINUTE }, copies: { ...off.copies, on: true, stored }, proposals: { on: true } };
const copies = (change: Partial<WalletShareState['copies']>, more: Partial<WalletShareState> = {}): WalletShareState => ({ ...on, ...more, copies: { ...on.copies, ...change } });
const proposes = (change: Partial<ProposalView> = {}, more: Partial<WalletShareState> = {}): WalletShareState => ({ ...on, ...more, proposal: { ...proposal, ...change } });

const restored = (check: RestoredCheck): WalletShareState => ({ ...off, restored: { madeAt: NOW, check } });

const remoteCopy = (copyId: string, change: Partial<RemoteCopy> = {}): RemoteCopy => ({ copyId, walletId: 'w_1', origin: 'other_phone', madeAt: NOW - 30 * MINUTE, receivedAt: NOW - 30 * MINUTE, bytes: 48_000, sha256: '', outdated: false, ...change });
const olderCopies = [remoteCopy('c_2', { madeAt: NOW - 3000 * MINUTE, outdated: true }), remoteCopy('c_3', { madeAt: NOW - 9000 * MINUTE, outdated: true, walletId: 'w_2', bytes: 1_300_000 })];

type WalletScreenName = 'balance' | 'walletSettings' | 'desktop' | 'copyPassword' | 'backup' | 'proposal' | 'chat' | 'restore' | 'restoreFromComputer' | 'restored';
const define = <Name extends string>(scenes: Record<Name, { screen: WalletScreenName; share: WalletShareState; remote?: RemoteCopy[] | string }>) => scenes;

export const walletScenes = define({
  balanceProposal: { screen: 'balance', share: proposes() },
  chatProposal: { screen: 'chat', share: proposes() },
  walletSettings: { screen: 'walletSettings', share: on },
  desktopOff: { screen: 'desktop', share: off },
  desktopOn: { screen: 'desktop', share: on },
  desktopOffline: { screen: 'desktop', share: { ...off, computer: 'offline', sharing: { ...off.sharing, computerHasOldData: true }, unsaved: true } },
  desktopOld: { screen: 'desktop', share: { ...off, computer: 'needs_update', canPropose: false } },
  desktopProposal: { screen: 'desktop', share: { ...proposes(), copies: { ...on.copies, problem: 'key_missing' } } },
  copyPassword: { screen: 'copyPassword', share: off },
  proposal: { screen: 'proposal', share: proposes() },
  proposalPreparing: { screen: 'proposal', share: proposes({ step: 'preparing', review: null }) },
  proposalSigning: { screen: 'proposal', share: proposes({ step: 'signing' }) },
  proposalFailed: { screen: 'proposal', share: proposes({ step: 'open', review: null, failure: 'SERVER_UNREACHABLE' }) },
  proposalRepeated: { screen: 'proposal', share: proposes({ repeatsPayment: true, isNewRecipient: false, expiresAt: NOW + 0.8 * MINUTE }) },
  proposalReviewOld: { screen: 'proposal', share: proposes({ review: { ...reviewOf(BITCOIN, '250000', ADDRESS), expiresAt: NOW } }) },
  proposalOffline: { screen: 'proposal', share: proposes({}, { computer: 'offline', canPropose: false }) },
  proposalUsdt: { screen: 'proposal', share: proposes(token(usdt)) },
  proposalUnverified: { screen: 'proposal', share: proposes(token(lookalike)) },
  proposalSent: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: { state: 'sent' } }) } },
  proposalSentUsdt: { screen: 'proposal', share: { ...on, proposal: closed({ ...token(usdt), review: null, outcome: { state: 'sent' }, reported: false }) } },
  proposalRejected: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: { state: 'rejected' } }) } },
  proposalUnsigned: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: { state: 'rejected' }, failure: 'AUTH_CANCELLED', reported: false }) } },
  proposalExpired: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: { state: 'expired' }, expiresAt: NOW }) } },
  proposalWithdrawn: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: null }) } },
  proposalNotSent: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: { state: 'failed', code: 'PROPOSAL_CHANGED' } }) } },
  proposalUncertain: { screen: 'proposal', share: { ...on, proposal: closed({ outcome: { state: 'uncertain' } }) } },
  proposalNone: { screen: 'proposal', share: on },
  copyCurrent: { screen: 'backup', share: on },
  copySending: { screen: 'backup', share: copies({ sending: true }) },
  copyOutdated: { screen: 'backup', share: copies({ stored: { ...stored, outdated: true } }) },
  copyUnreachable: { screen: 'backup', share: copies({ stored: { ...stored, outdated: true }, problem: 'not_stored' }, { computer: 'offline' }) },
  copyNever: { screen: 'backup', share: copies({ stored: null }) },
  copyNotMade: { screen: 'backup', share: copies({ problem: 'not_made' }) },
  copyTooLarge: { screen: 'backup', share: copies({ stored: null, problem: 'too_large' }) },
  copyNoRoom: { screen: 'backup', share: copies({ stored: null, problem: 'wallet_limit' }) },
  copyNoKey: { screen: 'backup', share: copies({ stored: { ...stored, outdated: true }, problem: 'key_missing' }) },
  copyRefused: { screen: 'backup', share: copies({ stored: null, problem: 'refused' }) },
  copyInFile: { screen: 'backup', share: off },
  restore: { screen: 'restore', share: off },
  restoreLink: { screen: 'restoreFromComputer', share: { ...off, computer: 'not_linked' } },
  restoreAway: { screen: 'restoreFromComputer', share: { ...off, computer: 'offline' } },
  restoreNone: { screen: 'restoreFromComputer', share: off },
  restoreUnread: { screen: 'restoreFromComputer', share: off, remote: 'UNAVAILABLE' },
  restoreCopies: { screen: 'restoreFromComputer', share: off, remote: [remoteCopy('c_1'), ...olderCopies] },
  restoreOld: { screen: 'restoreFromComputer', share: off, remote: olderCopies },
  restored: { screen: 'restored', share: restored('verified') },
  restoredChecking: { screen: 'restored', share: restored('checking') },
  restoredUnverified: { screen: 'restored', share: restored('unverified') },
  restoredMissing: { screen: 'restored', share: restored('missing') },
});
export type WalletSceneName = keyof typeof walletScenes;
