// Runs on the audio thread: hands the microphone to the page in frames of 20 ms at 16 kHz.
const FRAME_SAMPLES = 320;

registerProcessor('dictation-recorder', class extends AudioWorkletProcessor {
  frame = new Float32Array(FRAME_SAMPLES);
  filled = 0;

  process([[channel]]) {
    for (const sample of channel || []) {
      this.frame[this.filled++] = sample;
      if (this.filled === FRAME_SAMPLES) this.send();
    }
    return true;
  }

  send() {
    this.port.postMessage(this.frame, [this.frame.buffer]);
    this.frame = new Float32Array(FRAME_SAMPLES);
    this.filled = 0;
  }
});
