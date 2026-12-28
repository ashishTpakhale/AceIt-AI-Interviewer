import { useCallback, useEffect, useRef, useState } from "react";

export function useInterviewSpeech(videoRef, onTranscript) {
  const voice = useRef(null);
  const recognition = useRef(null);
  const stopSpeech = useRef(null);
  const [voiceGender, setVoiceGender] = useState("female");
  const [speaking, setSpeaking] = useState(false);
  const [subtitle, setSubtitle] = useState("");
  const [micOn, setMicOn] = useState(false);
  const [micError, setMicError] = useState("");
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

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
    if (!SpeechRecognition) return;
    const mic = new SpeechRecognition();
    mic.lang = "en-US";
    mic.continuous = true;
    mic.onstart = () => setMicOn(true);
    mic.onend = () => setMicOn(false);
    mic.onerror = (event) => {
      if (event.error !== "aborted") setMicError("Microphone unavailable. You can type your answer.");
    };
    mic.onresult = (event) => {
      let transcript = "";
      for (let index = event.resultIndex; index < event.results.length; index++) {
        if (event.results[index].isFinal) transcript += " " + event.results[index][0].transcript;
      }
      if (transcript) onTranscript(transcript);
    };
    recognition.current = mic;
    return () => {
      mic.onstart = mic.onend = mic.onerror = mic.onresult = null;
      mic.abort();
      recognition.current = null;
    };
  }, [SpeechRecognition, onTranscript]);

  const stopMic = useCallback(() => recognition.current?.abort(), []);
  const toggleMic = () => {
    if (!recognition.current || speaking) return;
    if (micOn) return stopMic();
    try {
      recognition.current.start();
      setMicError("");
    } catch {
      setMicError("Microphone unavailable. You can type your answer.");
    }
  };
  const cancelSpeech = useCallback(() => stopSpeech.current?.(), []);

  const speak = useCallback((message) => {
    const synthesis = window.speechSynthesis;
    if (!synthesis || typeof window.SpeechSynthesisUtterance !== "function" || !message) return Promise.resolve();
    stopSpeech.current?.();
    stopMic();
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
      utterance.onstart = () => {
        setSpeaking(true);
        videoRef.current?.play()?.catch(() => {});
      };
      utterance.onend = utterance.onerror = finish;
      setSubtitle(message);
      try {
        synthesis.speak(utterance);
      } catch {
        finish();
      }
    });
  }, [stopMic, videoRef]);

  return { speak, cancelSpeech, speaking, subtitle, voiceGender, micOn, micError, canUseMic: Boolean(SpeechRecognition), stopMic, toggleMic };
}
