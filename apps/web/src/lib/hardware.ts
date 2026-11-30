/**
 * Modular Browser Hardware Drivers (Soundbox, Voice Search, Cash Drawer & Thermal Print)
 * Clearly distinguishes supported Web APIs from OS/hardware-dependent interfaces.
 */

export function playPaymentSoundbox(amountRupees: number, locale: "en" | "ne" = "en") {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(587.33, now); // D5
      osc1.frequency.setValueAtTime(880, now + 0.14); // A5 pleasant merchant chime
      gain1.gain.setValueAtTime(0.18, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.46);
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const text =
        locale === "ne"
          ? `रुपैयाँ ${Math.round(amountRupees)} प्राप्त भयो। धन्यवाद!`
          : `Vyapar OS: Rupees ${Math.round(amountRupees)} received. Dhanyabad.`;
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = locale === "ne" ? "ne-NP" : "en-IN";
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    }
  } catch {
    // Audio playback blocked or unsupported in headless browser
  }
}

export function startVoiceSearch(params: {
  locale: "en" | "ne";
  onResult: (transcript: string) => void;
  onError: (msg: string) => void;
  onEnd?: () => void;
}): (() => void) | null {
  const SpeechRec =
    (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition ||
    (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;

  if (!SpeechRec) {
    params.onError("Web Speech API is not supported in this browser. Type in the search bar instead.");
    return null;
  }

  const recognition = new SpeechRec();
  recognition.lang = params.locale === "ne" ? "ne-NP" : "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript ?? "";
    if (transcript) params.onResult(transcript.trim());
  };
  recognition.onerror = () => {
    params.onError("Voice capture ended or microphone permission was denied.");
  };
  recognition.onend = () => {
    params.onEnd?.();
  };

  recognition.start();
  return () => recognition.stop();
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function getHardwareCapabilities() {
  return {
    webSerialSupported: typeof navigator !== "undefined" && "serial" in navigator,
    webBluetoothSupported: typeof navigator !== "undefined" && "bluetooth" in navigator,
    webUsbSupported: typeof navigator !== "undefined" && "usb" in navigator,
    cameraSupported: Boolean(typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia),
    speechRecognitionSupported: Boolean(
      typeof window !== "undefined" &&
        ("SpeechRecognition" in window || "webkitSpeechRecognition" in window)
    ),
  };
}
