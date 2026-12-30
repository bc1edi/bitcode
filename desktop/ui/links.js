// Opens the screen a bitcode:// link names. The main process has already checked the text; no link sends, approves or starts anything.
export function createLinkOpener({ api, t, toast, confirm, isDialogOpen, showWallet, showReview, showPhones, hasChat, openChat }) {
  let isReady = false;
  const openers = {
    wallet: () => showWallet(),
    review: () => showReview(),
    chat: async ({ chatId }) => { if (await hasChat(chatId)) await openChat(chatId); else toast(t('lk_noChat'), true); },
    pair: async () => { if (await confirm({ title: t('lk_pairTitle'), body: t('lk_pairBody'), confirmLabel: t('lk_pairOpen') })) showPhones(); }
  };
  async function open() {
    if (!isReady) return;
    const received = await api('link.take');
    if (!received) return;
    if (!received.ok) return toast(t('lk_refused'), true);
    // The page under a question must stay the one the question is about.
    if (isDialogOpen()) return toast(t('lk_busy'), true);
    await openers[received.link.route](received.link);
  }
  return { open, start: () => { isReady = true; return open(); } };
}
