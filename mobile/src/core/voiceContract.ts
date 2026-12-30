/** Local dictation on the phone: types only, no engine implements them yet. */

/** Where the words are recognised. The voice never goes to a cloud service. */
export type VoiceEngine = 'qvac-desktop' | 'qvac-android';

export type VoiceUnavailable = 'DESKTOP_DISCONNECTED' | 'QVAC_UNAVAILABLE' | 'MIC_DENIED';

export type VoiceCapability =
  | { readonly available: true; readonly engine: VoiceEngine }
  | { readonly available: false; readonly reason: VoiceUnavailable };

/** Same meaning as the Desktop settings with these names. */
export type VoiceTurnSettings = {
  readonly smartTurn: boolean;
  /** From 150 to 650. It counts only when shorter than the automatic pause. Null: automatic. */
  readonly dictationPauseMs: number | null;
};

export type VoiceClip = {
  /** Mono 16-bit PCM WAV at 16 kHz, 10 MiB at most, kept in memory and never logged. */
  readonly wavBase64: string;
  readonly language: 'it' | 'en';
};

/** The text goes into the message box. The user sends it. */
export type VoiceTranscript = {
  readonly text: string;
  readonly engine: VoiceEngine;
};

export type VoiceAdapter = {
  probe(): Promise<VoiceCapability>;
  /** Records one turn with the microphone of the phone. Null when nobody spoke. */
  listen(settings: VoiceTurnSettings, signal: AbortSignal): Promise<VoiceClip | null>;
  transcribe(clip: VoiceClip, signal: AbortSignal): Promise<VoiceTranscript>;
};
