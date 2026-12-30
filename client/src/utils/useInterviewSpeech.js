import { useCallback, useEffect, useRef, useState } from "react";
import { createInterviewRecognition, getSpeechRecognition } from "./interviewRecognition";

export function useInterviewSpeech(videoRef, onTranscript) {
  const voice = useRef(null);
  const recognition = useRef(null);
  const stopSpeech = useRef(null);
  const [voiceGender, setVoiceGender] = useState("female");
  const [speaking, setSpeaking] = useState(false);
  const [subtitle, setSubtitle] = useState("");
  const [micState, setMicState] = useState("idle");
  const [preview, setPreview] = useState("");
  const [micError, setMicError] = useState("");
  const Recognition = getSpeechRecognition(window);

  useEffect(() => {
    const synthesis = window.speechSynthesis;
    if (!synthesis) return;
    const pickVoice = () => {
      const voices = synthesis.getVoices();
      const female = voices.find(({ name }) => /zira|samantha|female/i.test(name));
      const male = voices.find(({ name }) => /david|mark|\bmale/i.test(name));
      voice.current = female || male || voices.find(({ lang }) => lang.startsWith("en")) || null;
      setVoiceGender(!female && male ? "male" : "female");
    };
    pickVoice();
    synthesis.addEventListener("voiceschanged", pickVoice);
    return () => {
      synthesis.removeEventListener("voiceschanged", pickVoice);
      stopSpeech.current?.();
    };
  }, []);

  useEffect(() => {
    if (!Recognition) return;
    const mic = createInterviewRecognition(Recognition, {
      onTranscript, onPreview: setPreview, onState: setMicState, onMessage: setMicError,
    });
    const onVisibilityChange = () => {
      if (document.hidden) mic.finish("Microphone stopped when you left this tab. You can resume speaking or type.");
    };
    recognition.current = mic;
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      mic.discard(true);
      recognition.current = null;
    };
  }, [Recognition, onTranscript]);

  const discardMic = useCallback(() => {
    recognition.current?.discard();
    setMicError("");
  }, []);
  const finishMic = useCallback(() => recognition.current?.finish(), []);
  const stopMic = useCallback(() => recognition.current?.stop(), []);
  const startMic = useCallback((canContinue) => {
    if (!stopSpeech.current) recognition.current?.start(() => !document.hidden && canContinue());
  }, []);
  const cancelSpeech = useCallback(() => stopSpeech.current?.(), []);

  const speak = useCallback((message) => {
    const synthesis = window.speechSynthesis;
    if (!synthesis || typeof window.SpeechSynthesisUtterance !== "function" || !message) return Promise.resolve();
    stopSpeech.current?.();
    recognition.current?.finish();
    return new Promise((resolve) => {
      const utterance = new window.SpeechSynthesisUtterance(message);
      utterance.lang = "en-US";
      utterance.voice = voice.current;
      utterance.rate = 0.92;
      const finish = () => {
        utterance.onstart = utterance.onend = utterance.onerror = null;
        clearTimeout(timeout);
        stopSpeech.current = null;
        const video = videoRef.current;
        if (video) {
          video.pause();
          video.currentTime = 0;
        }
        setSpeaking(false);
        setSubtitle("");
        resolve();
      };
      const cancel = () => { finish(); synthesis.cancel(); };
      const timeout = setTimeout(cancel, 7500);
      stopSpeech.current = cancel;
      utterance.onstart = () => videoRef.current?.play()?.catch(() => {});
      utterance.onend = utterance.onerror = finish;
      setSpeaking(true);
      setSubtitle(message);
      try {
        synthesis.speak(utterance);
      } catch {
        finish();
      }
    });
  }, [videoRef]);

  return { speak, cancelSpeech, speaking, subtitle, voiceGender, micState, micError, preview,
    canUseMic: Boolean(Recognition), startMic, stopMic, finishMic, discardMic };
}
