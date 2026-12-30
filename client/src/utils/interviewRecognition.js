export const answerLengthLimit = 5000;

export function getSpeechRecognition(browser) {
  if (!browser || browser.isSecureContext === false) return null;
  if (typeof browser.SpeechRecognition === "function") return browser.SpeechRecognition;
  return typeof browser.webkitSpeechRecognition === "function" ? browser.webkitSpeechRecognition : null;
}

export function appendAnswerTranscript(answer, transcript) {
  const text = transcript.trim();
  if (!text) return answer;
  const separator = answer && !/\s$/.test(answer) ? " " : "";
  return (answer + separator + text).slice(0, answerLengthLimit).toWellFormed();
}

const errors = {
  "not-allowed": "Microphone access was denied. Allow it in your browser or type your answer.",
  "service-not-allowed": "Speech recognition is blocked by your browser. You can type your answer.",
  "audio-capture": "No microphone is available. Check your input device or type your answer.",
  "no-speech": "No speech was detected. Try speaking again or type your answer.",
  network: "Speech recognition lost its connection. Try again or type your answer.",
  "language-not-supported": "Speech recognition is unavailable for this language. You can type your answer.",
  aborted: "The microphone was interrupted. You can resume speaking or edit your answer.",
};
const noSpeech = errors["no-speech"];

export function createInterviewRecognition(Recognition, { onTranscript, onPreview, onState, onMessage }) {
  let active = null;

  function close(session, { preserve = false, abort = false, message = "", silent = false } = {}) {
    if (active !== session) return;
    active = null;
    clearTimeout(session.stopTimer);
    const { mic, preview } = session;
    mic.onstart = mic.onend = mic.onerror = mic.onresult = mic.onnomatch = null;
    if (abort) {
      try { mic.abort(); } catch { /* The browser may already have closed the microphone. */ }
    }
    if (silent) return;
    if (preserve && preview) onTranscript(preview);
    onPreview("");
    onState("idle");
    onMessage(message);
  }

  function start(canContinue) {
    if (active || !canContinue()) return;
    onMessage("");
    let mic;
    try {
      mic = new Recognition();
      mic.lang = "en-US";
      mic.continuous = true;
      mic.interimResults = true;
    } catch {
      onMessage("Speech recognition could not start. You can type your answer.");
      return;
    }
    const session = { mic, preview: "", nextFinal: 0, heard: false, state: "starting" };
    active = session;
    onState(session.state);

    mic.onstart = () => {
      if (active !== session) return;
      if (!canContinue()) return close(session, { abort: true });
      session.state = "listening";
      onState(session.state);
    };
    mic.onresult = ({ results }) => {
      if (active !== session) return;
      if (!canContinue()) return close(session, { preserve: true, abort: true });
      const final = [];
      const preview = [];
      for (let index = session.nextFinal; index < results.length; index++) {
        const result = results[index];
        const text = result[0]?.transcript?.trim() || "";
        if (result.isFinal) {
          session.nextFinal = index + 1;
          if (text) final.push(text);
        } else if (text) {
          preview.push(text);
        }
      }
      if (final.length) onTranscript(final.join(" "));
      session.preview = preview.join(" ").slice(0, answerLengthLimit).toWellFormed();
      session.heard ||= Boolean(final.length || session.preview);
      onPreview(session.preview);
    };
    mic.onend = () => {
      const message = !session.heard ? noSpeech
        : session.state !== "stopping" ? "Microphone stopped. Resume speaking or review your transcript." : "";
      close(session, { preserve: true, message });
    };
    mic.onerror = ({ error }) => close(session, {
      preserve: true, abort: true,
      message: Object.hasOwn(errors, error) ? errors[error] : "Speech recognition stopped. Try again or type your answer.",
    });
    mic.onnomatch = () => close(session, {
      preserve: true, abort: true, message: "Speech could not be transcribed. Try again or type your answer.",
    });
    try {
      mic.start();
    } catch {
      close(session, { abort: true, message: "Speech recognition could not start. You can type your answer." });
    }
  }

  function stop() {
    const session = active;
    if (!session || session.state === "stopping") return;
    if (session.state === "starting") return close(session, { abort: true });
    session.state = "stopping";
    onState(session.state);
    // Give stop() a chance to deliver a final result. A stuck recognizer cannot hold the UI open.
    session.stopTimer = setTimeout(() => close(session, {
      preserve: true, abort: true, message: "Microphone stopped. Review your transcript or continue typing.",
    }), 1000);
    try { session.mic.stop(); } catch {
      close(session, { preserve: true, abort: true, message: "Microphone stopped. You can continue typing." });
    }
  }

  return {
    start,
    stop,
    finish: (message) => { if (active) close(active, { preserve: true, abort: true, message }); },
    discard: (silent = false) => { if (active) close(active, { abort: true, silent }); },
  };
}
