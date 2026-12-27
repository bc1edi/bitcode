// @ts-check
// The wallet on the linked phone, as the agent in Desktop can use it (docs/mobile-protocol.md, "Phone wallet").
// The controller runs both tools: the worker has no key, network or file of the phone.

/** @type {any[]} */
export const phoneWalletToolSchemas = [
  {
    name: "phone_wallet_status", mutating: false,
    description: "Balances and movements the linked phone shares with this computer, with the time they were read on the phone, how each token was checked, and the payment proposals made in this chat. Amounts are strings of whole base units (sats for btc), with exact display values. The keys are on the phone.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "phone_payment_propose", mutating: true,
    description: "Create a payment proposal for the wallet on the linked phone. The user reviews it on the phone, which computes the fee and signs or refuses. This tool does not pay. One proposal can be pending at a time and it lasts 10 minutes. Returns the proposal; its outcome appears in phone_wallet_status.",
    parameters: { type: "object", properties: {
      asset_id: { type: "string", minLength: 3, description: "btc or the full RGB contract ID" },
      amount: { type: "string", pattern: "^[1-9][0-9]{0,19}$", description: "Whole base units: sats for btc, the smallest unit for a token" },
      destination: { type: "string", minLength: 14, maxLength: 2048, description: "Bitcoin address for btc, RGB invoice for a token" },
      reason: { type: "string", minLength: 1, maxLength: 280, description: "Shown on the phone as text written by the agent" },
    }, required: ["asset_id", "amount", "destination", "reason"], additionalProperties: false },
  },
];
