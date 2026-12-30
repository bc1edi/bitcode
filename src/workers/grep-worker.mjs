import { parentPort, workerData } from "node:worker_threads";

// The parent handles all filesystem access and sends only approved names/lines.
const { pattern, flags, nameRe } = workerData;
let regex;
parentPort.on("message", ({ init, name, lines }) => {
  if (init) {
    try {
      regex = new RegExp(pattern, flags);
      parentPort.postMessage({ ready: true });
    } catch (err) {
      parentPort.postMessage({ error: err.message });
    }
  } else if (name !== undefined) {
    parentPort.postMessage({ include: nameRe.test(name) });
  } else {
    const matches = [];
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) matches.push(i);
    }
    parentPort.postMessage({ matches });
  }
});
