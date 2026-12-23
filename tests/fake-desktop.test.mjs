// The fake Desktop of scripts/mobile: what it sends matches the contract, and its options refuse real data.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import Ajv from "ajv";
import { createFakeController } from "../scripts/mobile/fake-controller.mjs";
import { parseOptions, runCommand, startFakeDesktop } from "../scripts/mobile/fake-desktop.mjs";
import { qrPng } from "../scripts/mobile/qr-image.mjs";

const schema = JSON.parse(readFileSync(new URL("./fixtures/mobile/schema.json", import.meta.url), "utf8"));
const ajv = new Ajv({ strict: true }).addSchema(schema, "mobile");
const assertMatches = (name, value) => {
  const validate = ajv.getSchema(`mobile#/definitions/${name}`);
  assert.ok(validate(value), `${name}: ${ajv.errorsText(validate.errors)}`);
};

test("the invented projects and chats match the contract", () => {
  const controller = createFakeController();
  const cursor = "0123456789abcdef.0";
  assertMatches("ProjectsResponse", controller.deviceRead({ projects: true }));
  const list = controller.deviceRead({ chats: true });
  assertMatches("ChatsResponse", { cursor, ...list });
  for (const { chatId } of list.chats) assertMatches("ChatResponse", { cursor, ...controller.deviceRead({ transcript: chatId }) });
  assert.deepEqual(new Set(list.chats.map(chat => chat.mode)), new Set(["manual", "assisted", "unattended"]));
  assert.ok(list.chats.some(chat => chat.state === "awaiting_approval"));
});

test("the fake Desktop writes a QR that matches the contract and takes its commands", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "bitcode-fake-desktop-"));
  const desktop = await startFakeDesktop({ home, qrHost: "10.0.2.2" });
  const printed = [];
  try {
    const text = desktop.qrText();
    assertMatches("Qr", JSON.parse(text));
    assert.equal(JSON.parse(text).p, desktop.port);
    for (const line of ["chats", "delay 5", "offline", "online", "restart", "old on", "old off", "cert new", "cert original", "drop", "revoke", "nonsense"]) {
      await runCommand(desktop, line, message => printed.push(message));
    }
    assert.match(printed[0], /chat-contact-form/);
    assert.equal(printed.at(-1), "Unknown command: nonsense. Type help.");
    assert.ok(!printed.some(message => message.startsWith("Failed")), printed.join("\n"));
    const image = await qrPng(text);
    if (image) assert.equal(image.subarray(1, 4).toString(), "PNG");
  } finally {
    await desktop.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("the address must be private and the data never the real ones", () => {
  const interfaces = { eth0: [{ family: "IPv4", internal: false, address: "192.168.1.9" }] };
  assert.equal(parseOptions([], interfaces).host, "192.168.1.9");
  const emulator = parseOptions(["--emulator"], interfaces);
  assert.equal(emulator.host, "127.0.0.1");
  assert.equal(emulator.qrHost, "10.0.2.2");
  assert.equal(emulator.isPrivate("192.168.1.9"), false);
  assert.throws(() => parseOptions(["--host", "8.8.8.8"], interfaces), /private/);
  assert.throws(() => parseOptions([], {}), /private/);
  assert.throws(() => parseOptions(["--emulator", "--home", path.join(homedir(), ".bitcode")]), /must not/);
  assert.throws(() => parseOptions(["--emulator", "--port", "80"]), /--port/);
});
