// The RGB contracts bitcode recognises by their ID. No Node module here: the Desktop window reads this file too.
// The same KaleidoSwap test USDT contracts as the phone (TokenCatalog.kt).
const TEST_USDT = [
  'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo',
  'rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0',
];
export const isRecognised = assetId => TEST_USDT.includes(assetId);
export const catalogRank = assetId => (isRecognised(assetId) ? TEST_USDT.indexOf(assetId) : TEST_USDT.length);
