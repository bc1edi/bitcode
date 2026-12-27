// Refusals that the terminal and the Wallet page explain with the same words.
export const REQUEST_USED = "this request has already been used for a payment; ask the receiver for a new one";

export const REQUEST_USED_TEXT = {
  it: "Questa richiesta è già stata usata per un pagamento. Chiedine una nuova a chi riceve.",
  en: "This request has already been used for a payment. Ask the recipient for a new one.",
};

/** What a person reads when a payment command fails. @param {string} message @param {string} [lang] */
export const refusalText = (message, lang = "en") => message === REQUEST_USED ? REQUEST_USED_TEXT[lang] || REQUEST_USED_TEXT.en : message;
