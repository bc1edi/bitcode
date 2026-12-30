// Alerts of the wallet and of the chats left open: the panel that lists them and their settings.
// An alert only opens a screen. A model starts only from its Continue button.

const RESERVE_TITLES = ['al_reserveNone', 'al_reserveOne'];

// `words` fills the texts in one pass, so a name chosen by the user or by a phone is never read as a slot.
export function describeAlert(alert, { t, time, satName }) {
  const words = (key, values) => t(key).replace(/\{(\w+)\}/g, (slot, name) => (Object.hasOwn(values, name) ? String(values[name]) : slot));
  const expires = alert.expiresAt && time(alert.expiresAt);
  switch (alert.kind) {
    case 'invoice': return { title: t('al_invoice'), body: words('al_invoiceBody', { time: expires }), opens: 'wallet' };
    case 'proposal': return { title: t('al_proposal'), body: words('al_proposalBody', { time: expires }), opens: 'wallet' };
    case 'phone_proposal': return { title: t('al_phoneProposal'), body: words('al_phoneProposalBody', { phone: alert.phoneName, chat: alert.chatName, time: expires }), opens: 'chat' };
    case 'reserve': return { title: t(RESERVE_TITLES[alert.freeOutputs]), body: t('al_reserveBody'), opens: 'node' };
    default: return { title: words('al_followup', { sat: satName(alert.satId) }), body: words('al_followupBody', { chat: alert.chatName, n: alert.openItems }), opens: 'chat', canContinue: true };
  }
}

const OPEN_LABELS = { wallet: 'al_openWallet', node: 'al_openNode', chat: 'al_openChat' };
const TOPICS = { invoices: 'al_setInvoices', proposals: 'al_setProposals', reserves: 'al_setReserves' };

export function createAlerts({ h, fill, t, api, guard, icon, showPanel, closeButton, closeDialog, satName, time, sats, actions, onChange, onSettings }) {
  let settings = null, alerts = [], panel = null;
  const isContinuing = new Set();

  function receive(state) {
    const hasNewSettings = JSON.stringify(settings) !== JSON.stringify(state.settings);
    ({ settings, alerts } = state);
    if (panel?.dialog.open) fill(panel.list, rows());
    onChange();
    if (hasNewSettings) onSettings();
  }

  const leaveTo = open => guard(async () => { closeDialog(panel?.dialog); await open(); });
  const openers = {
    wallet: () => leaveTo(() => actions.openView('wallet')),
    node: () => leaveTo(() => actions.openView('node')),
    chat: ({ sessionId }) => leaveTo(() => actions.openChat(sessionId)),
  };
  const dismiss = ({ id, level }) => guard(async () => receive(await api('proactivity.dismiss', { id, level })));

  const continueChat = ({ sessionId, satId }) => guard(async event => {
    if (isContinuing.has(sessionId)) return;
    isContinuing.add(sessionId);
    event.currentTarget.disabled = true;
    try {
      await api('chat.submit', { sessionId, text: t('al_continueText'), agent: satId });
      closeDialog(panel?.dialog);
      await actions.openChat(sessionId);
    } finally {
      isContinuing.delete(sessionId);
      if (panel?.dialog.open) fill(panel.list, rows());
    }
  });

  function row(alert) {
    const { title, body, opens, canContinue } = describeAlert(alert, { t, time, satName });
    return h('div', { class: 'walert', 'data-alert': alert.id }, icon(alert.kind === 'followup' ? 'clock' : 'info', { size: 20, cls: 'wico' }),
      h('div', {}, h('b', {}, title), h('p', {}, body), h('div', { class: 'wbtns' },
        canContinue ? h('button', { type: 'button', class: 'btn sm primary', disabled: isContinuing.has(alert.sessionId), onClick: continueChat(alert) }, t('al_continue')) : null,
        h('button', { type: 'button', class: 'btn sm', onClick: openers[opens](alert) }, t(OPEN_LABELS[opens])),
        h('button', { type: 'button', class: 'btn sm ghost', onClick: dismiss(alert) }, t('al_dismiss')))));
  }
  const rows = () => (alerts.length ? alerts.map(row) : h('p', { class: 'status' }, t('al_none')));

  function open() {
    const list = h('div', { class: 'alertlist', 'aria-live': 'polite' }, rows());
    const dialog = showPanel(h, { title: t('al_title'), closeButton: onClose => closeButton(h, t('close'), { autofocus: false, onClose }) }, list);
    panel = { dialog, list };
  }

  const change = toChange => guard(async event => {
    const { target } = event;
    try { receive(await api('proactivity.set', toChange(target.checked))); }
    catch (error) { target.checked = !target.checked; throw error; }
  });
  function toggle(id, label, isOn, toChange, hint = null) {
    const input = h('input', { type: 'checkbox', id, checked: isOn, 'aria-describedby': hint ? `${id}-hint` : false, onChange: change(toChange) });
    return [h('label', { for: id }, label), h('span', { class: 'row' }, input, hint ? h('span', { class: 'status', id: `${id}-hint` }, hint) : null)];
  }
  function settingsForm() {
    if (!settings) return null;
    return [h('div', { class: 'section' }, t('al_title')),
      h('div', { class: 'form' },
        toggle('al-pause', t('al_pause'), settings.paused, paused => ({ paused }), t('al_pauseHint')),
        Object.entries(TOPICS).map(([topic, label]) => toggle(`al-${topic}`, t(label), settings.alerts[topic], on => ({ alerts: { [topic]: on } })))),
      h('p', { class: 'status' }, t('al_localHint')),
      h('div', { class: 'form' },
        sats.map(sat => toggle(`al-followup-${sat}`, t('al_setFollowup').replace('{sat}', satName(sat)), settings.followups[sat], on => ({ followups: { [sat]: on } })))),
      h('p', { class: 'status' }, t('al_followupsHint'))];
  }

  return { receive, open, settingsForm, count: () => alerts.length, load: async () => receive(await api('proactivity.get')) };
}
