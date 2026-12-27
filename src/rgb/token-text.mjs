// How a token is named to people and to the agent: the words of the Wallet page, as plain facts.
import { isRecognised } from "./tokens.mjs";

const TEXTS = {
  en: {
    catalog: "recognised by bitcode", issued: "created by this node", compared: "verified by its ID", comparedLookalike: "ID compared", none: "asset to verify",
    USDT: "Not the USDT that bitcode recognises", BTC: "Not bitcoin: a token with a similar name", unit: "tokens", noTicker: "Token with no ticker",
  },
  it: {
    catalog: "riconosciuto da bitcode", issued: "creato da questo nodo", compared: "verificato con l’ID", comparedLookalike: "ID confrontato", none: "asset da verificare",
    USDT: "Non è l’USDT riconosciuto da bitcode", BTC: "Non è bitcoin: è un token con un nome simile", unit: "token", noTicker: "Token senza sigla",
  },
};
const textsOf = lang => TEXTS[lang] || TEXTS.en;

/** The unit after an amount. Only a recognised contract lends its ticker: any issuer can write "USDT". */
export const tokenUnit = (assetId, lang) => (isRecognised(assetId) ? "USDT" : textsOf(lang).unit);

export const tokenTicker = (token, lang) => token.ticker || textsOf(lang).noTicker;

/** How the contract was verified. "Verified" next to a borrowed name would read as proof that the name is right. */
export function tokenCheck({ verification, contract }, lang) {
  const texts = textsOf(lang);
  if (!verification) return texts.none;
  return contract?.imitates ? texts.comparedLookalike : texts[verification.method];
}

/** The imitation warning, or null. It stays whoever verified the token. */
export const tokenWarning = ({ contract }, lang) => textsOf(lang)[contract?.imitates] || null;
