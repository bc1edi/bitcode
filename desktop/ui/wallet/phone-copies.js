// The encrypted copies of the phones: how recent they are, how to delete them and who may download those of a removed phone.
const MAX_WALLETS = 2, BYTES_PER_MB = 1_000_000;

/** What the page may say about a copy. Only a phone that shares now tells which wallet it uses and that nothing is missing. */
export function copyState(copy) {
  if (!copy) return 'none';
  if (copy.currentWallet === false) return 'previous';
  if (copy.outdated) return 'old';
  return copy.outdated === false && copy.currentWallet ? 'fresh' : 'unknown';
}
/** The copy the card speaks of: a newer one of a previous wallet does not hide the one of the wallet in use. */
export const mainCopy = copies => copies.find(({ currentWallet }) => currentWallet) || copies[0];
/** The copies of one phone, a list for each wallet, the wallet in use first. The core lists the newest first and that order stays. */
export function walletsOf(copies) {
  const wallets = new Map();
  for (const copy of copies) wallets.set(copy.wallet, [...(wallets.get(copy.wallet) || []), copy]);
  return [...wallets.values()].sort(([a], [b]) => (b.currentWallet === true) - (a.currentWallet === true));
}
function walletTitle([{ currentWallet }], index) {
  if (currentWallet) return 'wa_ph_walletCurrent';
  if (currentWallet === false) return 'wa_ph_walletPrevious';
  return index ? 'wa_ph_walletOther' : 'wa_ph_walletNew';
}
export const sizeText = (bytes, language) => {
  const isLarge = bytes >= BYTES_PER_MB;
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: isLarge ? 1 : 0 }).format(isLarge ? bytes / BYTES_PER_MB : Math.max(1, bytes / 1000))} ${isLarge ? 'MB' : 'kB'}`;
};

const BADGES = { fresh: 'success', old: 'warning', none: 'warning', previous: 'warning' };

export function createPhoneCopies({ parts, state, run, redraw, focus }) {
  const { h, t, fill, fillNodes, glyph, mark, button, when, capital, readOnly, alert, radios, language } = parts;
  const nameOf = name => h('bdi', {}, name || t('wa_ph_unnamed'));
  const warningTile = () => h('span', { class: 'wtile wsmall' }, glyph('warning', 18));
  const show = (key, value, id) => { state[key] = value; state.problem = null; redraw(); focus(id); };

  function askDelete(group, copies, id) {
    const isAll = copies.length > 1, left = group.copies.filter(({ wallet, copyId }) => wallet === copies[0].wallet && !copies.some(copy => copy.copyId === copyId));
    // One question covers every copy listed in it. A failure stops the rest and the list says what is left.
    const remove = () => run(async invoke => {
      let answer;
      for (const { copyId } of copies) answer = await invoke('wallet.deletePhoneCopy', { deviceId: group.deviceId, copyId, confirmedId: copyId });
      return answer;
    }, { done: t(isAll ? 'wa_ph_deletedAll' : 'wa_ph_deleted'), focusId: `w-manage-${group.deviceId}` });
    return h('div', { class: 'wask', role: 'group', tabindex: '-1', id: 'w-ask-delete', 'aria-labelledby': 'w-ask-title' },
      h('p', { id: 'w-ask-title' }, isAll ? fill('wa_ph_askAll', { n: copies.length }) : fill('wa_ph_askOne', { when: when(copies[0].receivedAt) })),
      left.length ? null : h('p', {}, t('wa_ph_askLast')),
      h('div', { class: 'wbtns' }, button(t('wa_ph_deleteConfirm'), { variant: 'danger', id: 'w-delete-confirm', busy: state.busy, onClick: remove }),
        button(t('cancel'), { variant: 'ghost', id: 'w-delete-cancel', disabled: state.busy, onClick: () => show('deleting', null, id) })));
  }
  function deletion(group, copies, { key, label, text }) {
    const id = `w-delete-${key}`;
    if (state.deleting === key) return askDelete(group, copies, id);
    return button(text, { variant: 'sm danger', id, 'aria-label': label, disabled: state.busy, onClick: () => show('deleting', key, 'w-ask-delete') });
  }
  function copyRow(group, copy, index) {
    const time = when(copy.receivedAt), remove = deletion(group, [copy], { key: copy.copyId, label: fill('wa_ph_deleteOne', { when: time }), text: t('wa_ph_delete') });
    const isAsking = state.deleting === copy.copyId;
    return h('li', {}, h('div', { class: 'wcopyrow' }, h('div', { class: 'wtxt' }, h('b', {}, capital(time)), h('span', {}, `${t(index ? 'wa_ph_previous' : 'wa_ph_latest')}, ${sizeText(copy.bytes, language())}`)), isAsking ? null : remove), isAsking ? remove : null);
  }
  function walletCopies(group, copies, index, hasMany) {
    // The oldest copy names the group: if the list changes under an open question, the question closes.
    const key = `all-${group.deviceId}-${copies.at(-1).copyId}`, title = t(walletTitle(copies, index)), isTitled = hasMany || copies[0].currentWallet === false;
    return h('div', { class: 'wcopies' }, isTitled ? h('h4', {}, title) : null, h('ul', {}, copies.map((copy, position) => copyRow(group, copy, position))),
      copies.length > 1 ? h('div', { class: 'wall' }, deletion(group, copies, { key, label: isTitled ? `${t('wa_ph_deleteAll')}: ${title}` : false, text: t('wa_ph_deleteAll') })) : null);
  }
  function limitNotice() { return h('div', { class: 'wcopynote' }, alert({ lead: glyph('info'), title: t('wa_ph_limit'), body: t('wa_ph_limitBody') })); }
  function manage(group) {
    const id = `w-manage-${group.deviceId}`, isOpen = state.managing === group.deviceId, wallets = walletsOf(group.copies);
    return [wallets.length >= MAX_WALLETS && group.linked ? limitNotice() : null,
      isOpen ? h('div', { id: `${id}-list` }, wallets.map((copies, index) => walletCopies(group, copies, index, wallets.length > 1))) : null,
      h('div', { class: 'wcopyfoot' }, h('button', { type: 'button', class: 'wlink', id, 'aria-expanded': isOpen ? 'true' : 'false', onClick: () => { state.deleting = null; show('managing', isOpen ? null : group.deviceId, id); } }, t(isOpen ? 'wa_ph_manageClose' : 'wa_ph_manage')))];
  }

  function summary(kind, latest, isLinked) {
    if (kind === 'none') return t('wa_ph_noCopy');
    if (kind === 'previous') return t('wa_ph_noCurrent');
    const said = { fresh: ['wa_ph_keeps'], unknown: isLinked ? ['wa_ph_keeps', 'wa_ph_unknown'] : ['wa_ph_unknown'], old: isLinked ? ['wa_ph_old', 'wa_ph_renew'] : ['wa_ph_old'] }[kind];
    return [fill('wa_ph_last', { when: when(latest.receivedAt) }), ...said.map(t)].join(' ');
  }
  function head(kind, title, ...text) {
    return h('div', { class: 'wcopy' }, BADGES[kind] === 'warning' ? warningTile() : mark('file'),
      h('div', { class: 'wcopytext' }, h('b', {}, title), text), BADGES[kind] ? readOnly(`wa_ph_st_${kind}`, BADGES[kind]) : null);
  }
  /** The card of a linked phone. Without a name it is the phone the page shows. */
  function linkedCard(group, { name } = {}) {
    const latest = group && mainCopy(group.copies), kind = copyState(latest);
    return h('div', { class: 'wbox' }, head(kind, name === undefined ? t('wa_ph_copy') : fillNodes('wa_ph_copyOf', { name: nameOf(name) }), h('p', {}, summary(kind, latest, true))), latest ? manage(group) : null);
  }

  function releaseForm(group, phones, releases) {
    const target = state.releaseTo ?? phones[0].deviceId, id = `w-release-${group.deviceId}`;
    const isReplacing = releases.some(({ releasedTo, deviceId }) => releasedTo === target && deviceId !== group.deviceId);
    const confirm = () => run(invoke => invoke('wallet.releasePhoneCopies', { fromDeviceId: group.deviceId, toDeviceId: target }), { done: t('wa_ph_releaseDone'), focusId: `w-unrelease-${group.deviceId}` });
    return h('div', { class: 'wask', role: 'group', tabindex: '-1', id: 'w-ask-release', 'aria-label': t('wa_ph_release') },
      phones.length > 1 ? radios({ name: 'w-release-to', legend: t('wa_ph_releaseTo'), isLegendShown: true, selected: target, onPick: deviceId => { state.releaseTo = deviceId; redraw(); },
        choices: phones.map(phone => ({ value: phone.deviceId, label: nameOf(phone.name), detail: fill('wa_ph_lastAccess', { when: when(phone.lastAccessAt) }) })) })
        : h('p', { class: 'wstrong' }, fillNodes('wa_ph_releaseToOne', { name: nameOf(phones[0].name) })),
      h('p', {}, t('wa_ph_releaseBody'), isReplacing ? ` ${t('wa_ph_releaseOne')}` : null),
      h('div', { class: 'wbtns' }, button(t('wa_ph_releaseConfirm'), { variant: 'primary', id: 'w-release-confirm', busy: state.busy, onClick: confirm }),
        button(t('cancel'), { variant: 'ghost', id: 'w-release-cancel', disabled: state.busy, onClick: () => show('releasing', null, id) })));
  }
  function release(group, phones, releases) {
    if (!phones.length) return h('p', { class: 'wnote' }, t('wa_ph_releaseLink'));
    if (state.releasing === group.deviceId) return releaseForm(group, phones, releases);
    const open = button(t('wa_ph_release'), { id: `w-release-${group.deviceId}`, disabled: state.busy, onClick: () => { state.releaseTo = null; show('releasing', group.deviceId, 'w-ask-release'); } });
    if (!group.releasedTo) return h('div', { class: 'wbtns' }, open);
    const revoke = () => run(invoke => invoke('wallet.releasePhoneCopies', { fromDeviceId: group.deviceId, toDeviceId: null }), { done: t('wa_ph_unreleaseDone'), focusId: `w-release-${group.deviceId}` });
    return [h('p', { class: 'wstrong' }, fillNodes('wa_ph_released', { name: nameOf(phones.find(({ deviceId }) => deviceId === group.releasedTo)?.name) })),
      h('div', { class: 'wbtns' }, button(t('wa_ph_unrelease'), { id: `w-unrelease-${group.deviceId}`, busy: state.busy, onClick: revoke }))];
  }
  function removedCard(group, { phones, copies }) {
    const latest = group.copies[0], kind = copyState(latest);
    return h('div', { class: 'wbox' }, head(kind, fillNodes('wa_ph_gone', { name: nameOf(group.name) }), h('p', {}, t('wa_ph_goneBody')), h('p', {}, summary(kind, latest, false))),
      h('div', { class: 'wrelease' }, release(group, phones, copies)), manage(group));
  }

  /** The other phones that have copies here: linked ones the page is not showing, and removed ones. */
  function others(data, selected) {
    const groups = data.copies.filter(({ deviceId }) => deviceId !== selected);
    if (!groups.length) return null;
    const phoneOf = group => data.phones.find(({ deviceId }) => deviceId === group.deviceId);
    return [h('div', { class: 'wsec-h' }, h('h3', {}, t('wa_ph_others'))),
      groups.map(group => (group.linked ? linkedCard(group, { name: phoneOf(group)?.name ?? group.name }) : removedCard(group, data)))];
  }
  const unreadable = retry => alert({ lead: glyph('warning'), title: t('wa_ph_copiesUnread'), body: t('wa_ph_copiesUnreadBody'), actions: [retry] });
  return { linkedCard, others, unreadable };
}
